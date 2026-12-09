"""Persistent Gemma worker; each process keeps its MLX model in memory."""
import contextlib
import json
import sys

TRANSCRIPT_CHUNK_CHARS = 8_192


def emit(**payload):
    print(json.dumps(payload, ensure_ascii=False), file=sys.__stdout__, flush=True)


def emit_transcript(text: str):
    """Write transcript chunks small enough for the parent's line reader."""
    for offset in range(0, len(text), TRANSCRIPT_CHUNK_CHARS):
        emit(status="transcript_chunk", text=text[offset:offset + TRANSCRIPT_CHUNK_CHARS])


def memory_usage(mx):
    metrics = {}
    for key, method_name in (
        ("active_bytes", "get_active_memory"),
        ("cached_bytes", "get_cache_memory"),
        ("peak_bytes", "get_peak_memory"),
    ):
        try:
            metrics[key] = int(getattr(mx, method_name)())
        except (AttributeError, RuntimeError, TypeError, ValueError):
            metrics[key] = 0
    return metrics


def main():
    import mlx.core as mx

    from .gemma import transcribe

    for line in sys.stdin:
        try:
            job = json.loads(line)
            emit(status="preparing", percent=0.0, gpu_memory=memory_usage(mx))

            def report(stage, percent):
                emit(
                    status="processing",
                    stage=stage,
                    percent=round(percent, 1),
                    gpu_memory=memory_usage(mx),
                )

            with contextlib.redirect_stdout(sys.stderr):
                text = transcribe(
                    job["audio_path"],
                    language=job.get("language"),
                    initial_prompt=job.get("initial_prompt"),
                    progress=report,
                )
            emit_transcript(text)
            emit(status="completed", percent=100.0, gpu_memory=memory_usage(mx))
        except Exception as exc:
            emit(status="error", message=f"{type(exc).__name__}: {exc}")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        emit(status="error", message=f"Worker startup failed: {type(exc).__name__}: {exc}")
        raise
