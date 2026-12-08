# Whisper transcription

Use Python 3.12 on an Apple Silicon Mac. Create and activate a virtual environment, then install dependencies:

```sh
python3.12 --version
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

Copy `.env.example` to `.env` and set `WHISPER_SOURCE_DIR` to the folder containing `.m4a` files and `WHISPER_BASE_URLS` to a comma-separated list of transcription server base URLs. `.env` is ignored by Git. The server receives audio files at runtime and does not read the recordings list.

```sh
cp .env.example .env
# Edit .env with your recordings folder and backend URLs.
```

Start the server in one terminal:

```sh
.venv/bin/uvicorn server.app:app --host 127.0.0.1 --port 8000
```

Run the batch client in another terminal:

```sh
source .venv/bin/activate
python -m client.main
```

The client checks each backend's `GET /health` endpoint before submitting work. Health verifies the backend has both `mlx` and `mlx_whisper` installed and reports its configured `WHISPER_WORKERS` count plus host CPU, memory, disk, and MLX memory usage. The client displays these metrics and uses the worker count as the backend's simultaneous request capacity, so deployments with more workers receive proportionally more recordings at once. MLX exposes allocator memory metrics; the current health response leaves GPU compute utilization unavailable. The client checks health every five seconds, pauses new work for unavailable backends, and retries interrupted recordings on an available backend. If all backends are down, it waits and resumes when one returns. Install `requirements.txt` in the Python environment used by every transcription server, then restart those servers. If the Whisper model is not cached, its download starts on the first transcription and download progress is shown in the client and server terminal. Later files reuse the cached model. The client uploads configured `.m4a` files to healthy backends, shows live progress, and saves transcripts under `client/transcripts/`. It skips a recording when its corresponding transcript already exists. If a client disconnects, the server stops that transcription and discards its worker process; its model will reload when that worker is needed again. Each server runs one persistent worker by default; set `WHISPER_WORKERS` to change that. Each worker keeps its own model copy loaded, so higher worker counts use more memory.
