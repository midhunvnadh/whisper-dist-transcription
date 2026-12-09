"""Local FastAPI endpoint for streaming transcription progress."""
import asyncio
import contextlib
import importlib.util
import json
import os
import sys
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse

from .gemma import configured_model_id
from .metrics import collect_system_usage

worker_count = max(1, int(os.getenv("WHISPER_WORKERS", "1")))
worker_slots = [{"process": None, "gpu_memory": None, "busy": False} for _ in range(worker_count)]
available_workers = asyncio.Queue()
for slot in worker_slots:
    available_workers.put_nowait(slot)

WORKER_OUTPUT_LINE_LIMIT = 16 * 1024 * 1024


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    processes = []
    for slot in worker_slots:
        process = slot["process"]
        if process is not None and process.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                process.terminate()
            processes.append(process)
        slot["process"] = None
        slot["gpu_memory"] = None
        slot["busy"] = False
    await asyncio.gather(*(process.wait() for process in processes), return_exceptions=True)


app = FastAPI(title="Gemma 4 transcription", lifespan=lifespan)


def event(data: dict) -> str:
    return f"data: {json.dumps(data, ensure_ascii=False)}\n\n"


@app.get("/health")
async def health():
    missing = [name for name in ("mlx", "mlx_vlm", "av") if importlib.util.find_spec(name) is None]
    if missing:
        raise HTTPException(
            status_code=503,
            detail={
                "status": "not_ready",
                "missing_modules": missing,
                "python": sys.executable,
            },
        )
    system = await asyncio.to_thread(collect_system_usage, worker_slots)
    return {"status": "ok", "workers": worker_count, "model": configured_model_id(), "system": system}


@app.post("/transcribe", response_class=StreamingResponse)
async def transcribe(
    file: UploadFile = File(...),
    language: str | None = Form(default=None),
    initial_prompt: str | None = Form(default=None),
):
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in {".wav", ".flac", ".m4a", ".mp3"}:
        raise HTTPException(status_code=400, detail="Unsupported audio file type")
    temp = tempfile.NamedTemporaryFile(prefix="gemma-", suffix=suffix, delete=False)
    path = temp.name
    try:
        while chunk := await file.read(1024 * 1024):
            temp.write(chunk)
    except Exception:
        temp.close()
        os.unlink(path)
        raise
    finally:
        await file.close()
    temp.close()

    async def stream():
        yield event({"status": "queued", "file": file.filename})
        messages = asyncio.Queue()

        async def run_job():
            slot = None
            process = None
            try:
                slot = await available_workers.get()
                slot["busy"] = True
                process = slot["process"]
                if process is None or process.returncode is not None:
                    process = await asyncio.create_subprocess_exec(
                            sys.executable, "-m", "server.worker",
                            stdin=asyncio.subprocess.PIPE,
                            stdout=asyncio.subprocess.PIPE,
                            stderr=None,
                            cwd=Path(__file__).resolve().parent.parent,
                            limit=WORKER_OUTPUT_LINE_LIMIT,
                        )
                    slot["process"] = process
                transcript_parts = []
                command = json.dumps({
                    "audio_path": path,
                    "language": language,
                    "initial_prompt": initial_prompt,
                })
                process.stdin.write((command + "\n").encode())
                await process.stdin.drain()
                while line := await process.stdout.readline():
                    try:
                        payload = json.loads(line)
                    except (ValueError, UnicodeDecodeError):
                        continue
                    if payload.get("status") == "transcript_chunk":
                        chunk = payload.get("text")
                        if isinstance(chunk, str):
                            transcript_parts.append(chunk)
                        continue
                    if payload.get("status") == "completed":
                        payload["text"] = "".join(transcript_parts)
                    if isinstance(payload.get("gpu_memory"), dict):
                        slot["gpu_memory"] = payload["gpu_memory"]
                    await messages.put(payload)
                    if payload.get("status") in {"completed", "error"}:
                        break
                else:
                    slot["process"] = None
                    slot["gpu_memory"] = None
                    await messages.put({"status": "error", "message": "Transcription worker stopped"})
                if process.returncode is not None:
                    slot["process"] = None
                    slot["gpu_memory"] = None
            except asyncio.CancelledError:
                if slot is not None:
                    process = slot["process"]
                    if process is not None and process.returncode is None:
                        process.terminate()
                        await process.wait()
                    slot["process"] = None
                    slot["gpu_memory"] = None
                raise
            except Exception as exc:
                if process is not None and process.returncode is None:
                    with contextlib.suppress(ProcessLookupError):
                        process.terminate()
                    with contextlib.suppress(Exception):
                        await process.wait()
                if slot is not None:
                    slot["process"] = None
                    slot["gpu_memory"] = None
                await messages.put({
                    "status": "error",
                    "message": f"Transcription worker failed: {type(exc).__name__}: {exc}",
                })
            finally:
                if os.path.exists(path):
                    os.unlink(path)
                if slot is not None:
                    slot["busy"] = False
                    available_workers.put_nowait(slot)
                await messages.put(None)

        # Each persistent worker handles a separate upload concurrently and retains
        # its model between jobs; client disconnects don't abandon worker output.
        job_task = asyncio.create_task(run_job())
        try:
            while True:
                payload = await messages.get()
                if payload is None:
                    break
                yield event(payload)
        finally:
            if not job_task.done():
                job_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await job_task

    return StreamingResponse(stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
