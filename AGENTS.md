# Repository guidance

## Project structure

- `client/config.py` reads local environment configuration and discovers input recordings.
- `client/backends.py` checks backend health and worker capacity.
- `client/transcription.py` uploads one recording and reads its progress stream.
- `client/dashboard.py` renders batch progress in the terminal.
- `client/runner.py` schedules recordings across healthy backends and handles retries.
- `client/main.py` is the command line entry point.
- `server/app.py` exposes the HTTP API; `server/metrics.py` gathers host and worker usage; `server/worker.py` owns the persistent transcription subprocess; `server/lib.py` wraps the transcription library.

Keep each module focused on one responsibility. Put orchestration in `runner.py`, keep the command line entry point small, and avoid circular imports.

## Runtime behavior

- The client reads backend URLs from `WHISPER_BASE_URLS` and recordings from `WHISPER_SOURCE_DIR`.
- `/health` returns backend worker capacity and system usage. Keep its response aligned with the client parser, and use the worker count to limit concurrent submissions per backend.
- Preserve the client's ability to pause on unavailable backends, retry interrupted work, and resume when a backend recovers.
- The server reads `WHISPER_WORKERS` at startup. Each worker holds its own model copy in memory.
- Transcripts are written beneath `client/transcripts/`; existing transcripts are skipped.

## Change conventions

- Use Python 3.12 and the existing dependencies. Keep names and functions explicit and prefer small, typed helpers.
- Update `README.md` when configuration, setup, or user-visible behavior changes.
- Do not commit `.env`, credentials, recordings, generated transcripts, or local virtual environments.
- Keep the HTTP contract between `client` and `server` consistent when changing either side.
