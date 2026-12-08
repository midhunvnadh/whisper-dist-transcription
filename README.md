# Whisper transcription control room

A local Node.js control API and React dashboard for scheduling recordings across Whisper servers. The API uses Hono; npm workspaces and Turborepo run the API and web app together. The dashboard supports adding/removing nodes, health checks, starting/pausing/resuming batches, resource monitoring, and per-file progress.

## Requirements

- Node.js 20 or newer and npm.
- Python 3.12 on each Apple Silicon transcription server.

Install the workspace dependencies from the repository root:

```sh
npm install
```

Install the transcription server dependencies in its Python environment:

```sh
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
```

Set `WHISPER_SOURCE_DIR` in `.env`:

```sh
cp .env.example .env
# Set the recordings directory. Add transcription servers from the dashboard.
```

Transcription servers are loaded from and saved to `client/.state/nodes.json` by default. Add or remove nodes in the dashboard; changes persist across restarts. Set `WHISPER_CLIENT_STATE` to use a different JSON file path. A fresh install creates this file with an empty node list.

## Development

Run both the Hono API and Vite development server through Turborepo:

```sh
npm run dev
```

Open `http://127.0.0.1:5173`. The API listens on `http://127.0.0.1:8001`; its interactive OpenAPI docs are at `/docs` and its OpenAPI document is at `/openapi.json`.

For a single-process deployment, build the web workspace and run the API. Hono serves the built React app when `apps/web/dist` exists:

```sh
npm run build
npm run start --workspace @whisper/api
```

## Transcription servers

Run `server.app:app` on each machine that processes audio. Configure `WHISPER_WORKERS` per server before starting it; `/health` reports its capacity. Install `requirements.txt` and restart deployed servers after dependency changes. Each worker keeps its own model copy in memory.

The control API checks nodes every five seconds and supports an on-demand health check. It schedules no more simultaneous requests than each server's `/health` worker count. Network-failed recordings are retried on another healthy server. Pausing stops new assignments and lets active recordings finish. If all servers are unavailable, the batch waits for one to recover.

Worker `/health` responses include host CPU, memory, disk, worker counts, and MLX allocator memory. MLX currently exposes allocator memory metrics rather than GPU compute utilization, so the dashboard labels compute utilization as unavailable.

## API

- `GET /api/state` returns node health, job counts, and every recording's status.
- `GET /api/events` streams complete dashboard snapshots using server-sent events.
- `POST /api/nodes` adds a node; `POST /api/nodes/{id}/health` checks it; `DELETE /api/nodes/{id}` removes it.
- `POST /api/jobs` scans the recordings directory and starts a batch.
- `POST /api/jobs/{id}/stop` pauses after active files finish; `POST /api/jobs/{id}/resume` resumes queued files.

Request validation and the OpenAPI document are generated from the Hono Zod route schemas.

## Tests

Run backend and frontend unit tests, then build/typecheck both workspaces:

```sh
npm test
npm run build
```
