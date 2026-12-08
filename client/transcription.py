"""Upload a recording and consume the server's progress event stream."""
import json
import queue
from pathlib import Path

import requests

from .backends import BackendUnavailable


def transcribe_recording(path: str, output: Path, base_url: str, updates: queue.Queue):
    with open(path, "rb") as audio:
        try:
            response = requests.post(
                f"{base_url.rstrip('/')}/transcribe",
                files={"file": (Path(path).name, audio, "audio/mp4")},
                headers={"Accept": "text/event-stream"},
                stream=True,
                timeout=(5, 60),
            )
            if response.status_code >= 500:
                response.close()
                raise BackendUnavailable(f"HTTP {response.status_code}")
            response.raise_for_status()
            transcript = None
            try:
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
            finally:
                response.close()

            if transcript is None:
                raise BackendUnavailable("server closed the progress stream before completing")
        except requests.HTTPError as exc:
            if exc.response is not None:
                exc.response.close()
            if exc.response is not None and exc.response.status_code < 500:
                raise RuntimeError(f"HTTP {exc.response.status_code}: {exc.response.text[:500]}") from exc
            raise BackendUnavailable(str(exc)) from exc
        except requests.RequestException as exc:
            raise BackendUnavailable(str(exc)) from exc

    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(transcript.strip() + "\n", encoding="utf-8")
