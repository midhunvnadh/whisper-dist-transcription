# Whisper transcription

Use Python 3.12 on an Apple Silicon Mac. Create and activate a virtual environment, then install dependencies:

```sh
python3.12 --version
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

In `client/config.py`, set `source_dir` to the folder containing `.m4a` files and `base_urls` to the transcription server base URLs. The server receives audio files at runtime and does not read the recordings list.

Start the server in one terminal:

```sh
.venv/bin/uvicorn server.app:app --host 127.0.0.1 --port 8000
```

Run the batch client in another terminal:

```sh
source .venv/bin/activate
python -m client.main
```

The client checks each backend's `GET /health` endpoint before submitting work, uploads configured `.m4a` files to healthy backends, shows live progress, and saves transcripts under `client/transcripts/`. It skips a recording when its corresponding transcript already exists. The client keeps one active request per healthy base URL and assigns the next recording to that URL when it becomes free. Each server runs one persistent worker by default; set `WHISPER_WORKERS` to change that. Each worker keeps its own model copy loaded, so higher worker counts use more memory.
