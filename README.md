# Whisper transcription

Install dependencies on an Apple Silicon Mac:

```sh
.venv/bin/pip install -r requirements.txt
```

The transcription API is in `server/`. It receives an audio file at runtime and does not read the recordings list. The Python batch client and recordings configuration are in `client/`; set the recordings folder in `client/config.py`.

```sh
.venv/bin/uvicorn server.app:app --host 127.0.0.1 --port 8000
```

Then run the batch client in another terminal:
~
```sh
.venv/bin/python -m client.main
```

The client processes configured `.m4a` files, uploads each file to the API, shows live progress in the terminal, and saves transcripts under `client/transcripts/`. It skips a recording when its corresponding transcript file already exists. Set `base_urls` in `client/config.py` to the server base URLs. The client keeps one active request per URL, assigning the next recording to a URL when its previous request finishes. Each server runs one persistent worker by default; set `WHISPER_WORKERS` to change that. Each worker keeps its own model copy loaded, so higher worker counts use more memory. Restarting the server clears its loaded models.
