"""Transcribe configured M4A recordings up to backend worker capacity."""
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
import json
import queue
import sys
from pathlib import Path

import requests

from .config import base_urls, files, source_dir, transcript_dir


def transcribe_recording(path: str, output: Path, base_url: str, updates: queue.Queue):
    with open(path, "rb") as audio:
        response = requests.post(
            f"{base_url.rstrip('/')}/transcribe",
            files={"file": (Path(path).name, audio, "audio/mp4")},
            headers={"Accept": "text/event-stream"},
            stream=True,
        )
        response.raise_for_status()
        transcript = None
        for line in response.iter_lines(decode_unicode=True):
            if not line or not line.startswith("data: "):
                continue
            message = json.loads(line[6:])
            status = message.get("status")
            if status == "preparing":
                updates.put((path, "Loading model", 0))
            elif status == "model_download":
                updates.put((path, "Downloading model", message["percent"]))
            elif status == "processing":
                updates.put((path, "Transcribing", message["percent"]))
            elif status == "completed":
                transcript = message["text"]
                updates.put((path, "Saving transcript", 100))
            elif status == "error":
                raise RuntimeError(message.get("message", "transcription failed"))
        response.close()
        if transcript is None:
            raise RuntimeError("Server closed the progress stream without a transcript")

    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(transcript.strip() + "\n", encoding="utf-8")


def render(active: dict, completed: int, skipped: int, failed: int, total: int):
    lines = [f"Whisper batch transcription  |  Done {completed}/{total}  Skipped {skipped}  Failed {failed}"]
    for name, (status, percent, server_url) in active.items():
        width = 24
        filled = round(width * percent / 100)
        bar = "█" * filled + "░" * (width - filled)
        lines.append(f"{name}\n  Server: {server_url}\n  {status:17} [{bar}] {percent:5.1f}%")
    if not active:
        lines.append("Waiting for recordings…")
    # Redraw one dashboard in place instead of printing a fresh screen per update.
    sys.stdout.write("\033[2J\033[H" + "\n".join(lines) + "\n")
    sys.stdout.flush()


def healthy_servers():
    healthy = []
    for configured_url in base_urls:
        base_url = configured_url.strip().rstrip("/")
        if not base_url:
            continue
        try:
            response = requests.get(f"{base_url}/health", timeout=5)
            if not response.ok:
                raise RuntimeError(f"HTTP {response.status_code}: {response.text[:500]}")
            health = response.json()
            if not isinstance(health, dict):
                raise RuntimeError("unexpected health response")
            if health.get("status") != "ok":
                raise RuntimeError("unexpected health response")
            workers = int(health.get("workers", 1))
            if workers < 1:
                raise RuntimeError("health response must report at least one worker")
            healthy.append((base_url, workers))
            print(f"Backend ready: {base_url} ({workers} worker{'s' if workers != 1 else ''})")
        except (requests.RequestException, TypeError, ValueError, RuntimeError) as exc:
            print(f"Backend unavailable: {base_url} ({exc})")
    return healthy


def main():
    servers = healthy_servers()
    if not servers:
        print("No healthy transcription backends; stopping without starting transcription.")
        return
    slots = [url for url, workers in servers for _ in range(workers)]

    transcript_dir.mkdir(parents=True, exist_ok=True)
    recordings = files()
    if not recordings:
        print("No M4A recordings found.")
        return

    pending = []
    skipped = 0
    for path in recordings:
        relative = Path(path).relative_to(Path(source_dir))
        output = transcript_dir / relative.with_suffix(".txt")
        if output.is_file():
            skipped += 1
            continue
        pending.append((path, output, relative.as_posix()))

    updates = queue.Queue()
    active = {}
    completed = failed = 0
    futures = {}
    with ThreadPoolExecutor(max_workers=len(slots)) as pool:
        pending_iter = iter(pending)
        for url in slots:
            try:
                path, output, name = next(pending_iter)
            except StopIteration:
                break
            active[name] = ("Starting", 0, url)
            futures[pool.submit(transcribe_recording, path, output, url, updates)] = (path, name, url)
        render(active, completed, skipped, failed, len(recordings))

        while futures:
            while True:
                try:
                    path, status, percent = updates.get_nowait()
                except queue.Empty:
                    break
                for candidate, name, url in futures.values():
                    if candidate == path:
                        active[name] = (status, percent, url)
                        break
            done, _ = wait(futures, timeout=0.2, return_when=FIRST_COMPLETED)
            for future in done:
                _, name, url = futures.pop(future)
                try:
                    future.result()
                    completed += 1
                    active.pop(name, None)
                except (requests.RequestException, RuntimeError, OSError, ValueError) as exc:
                    failed += 1
                    active[name] = (f"Failed: {exc}", 0, url)
                try:
                    path, output, next_name = next(pending_iter)
                except StopIteration:
                    continue
                active[next_name] = ("Starting", 0, url)
                futures[pool.submit(transcribe_recording, path, output, url, updates)] = (path, next_name, url)
            render(active, completed, skipped, failed, len(recordings))

    print(f"\nFinished: {completed} transcribed, {skipped} skipped, {failed} failed.")


if __name__ == "__main__":
    main()
