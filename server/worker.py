"""Persistent transcription worker; keeps MLX Whisper's model in memory."""
import contextlib
import io
import json
import sys


def emit(**payload):
    print(json.dumps(payload, ensure_ascii=False), file=sys.__stdout__, flush=True)


def main():
    import tqdm
    import mlx_whisper.load_models as load_models

    class DownloadProgress(tqdm.tqdm):
        def __init__(self, *args, **kwargs):
            self.is_transfer = kwargs.get("desc") == "Downloading bytes"
            self.last_percent = None
            kwargs["file"] = io.StringIO()
            kwargs["disable"] = False
            super().__init__(*args, **kwargs)

        def show_download(self, percent):
            width = 28
            filled = round(width * percent / 100)
            bar = "█" * filled + "░" * (width - filled)
            print(f"\rModel download [{bar}] {percent:5.1f}%", file=sys.stderr, end="\n" if percent >= 100 else "", flush=True)

        def update(self, n=1):
            result = super().update(n)
            if self.is_transfer and self.total:
                percent = round(min(100, max(0, self.n / self.total * 100)), 1)
                if percent != self.last_percent:
                    emit(status="model_download", percent=percent)
                    self.show_download(percent)
                    self.last_percent = percent
            return result

    original_snapshot_download = load_models.snapshot_download

    def snapshot_download_with_progress(*args, **kwargs):
        kwargs["tqdm_class"] = DownloadProgress
        return original_snapshot_download(*args, **kwargs)

    load_models.snapshot_download = snapshot_download_with_progress

    class Progress(tqdm.tqdm):
        def __init__(self, *args, **kwargs):
            kwargs["file"] = io.StringIO()
            super().__init__(*args, **kwargs)
            emit(status="processing", percent=0.0)

        def update(self, n=1):
            result = super().update(n)
            if self.total:
                emit(status="processing", percent=round(min(100, max(0, self.n / self.total * 100)), 1))
            return result

    tqdm.tqdm = Progress
    from .lib import transcribe

    for line in sys.stdin:
        try:
            job = json.loads(line)
            emit(status="preparing", percent=None)
            with contextlib.redirect_stdout(sys.stderr):
                text = transcribe(
                    job["audio_path"],
                    language=job.get("language"),
                    initial_prompt=job.get("initial_prompt"),
                )
            emit(status="completed", percent=100.0, text=text)
        except Exception as exc:
            emit(status="error", message=str(exc))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        emit(status="error", message=f"Worker startup failed: {type(exc).__name__}: {exc}")
        raise
