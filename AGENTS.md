# Repository guidance

## Project structure

- `apps/api/src/config.ts` reads environment and path configuration.
- `apps/api/src/backends.ts` checks transcription-server health and streams individual files.
- `apps/api/src/job-manager.ts` owns nodes, health monitoring, batch scheduling, persistence, and retries.
- `apps/api/src/server.ts` defines the Hono API and OpenAPI contract.
- `apps/api/src/index.ts` starts the Node server.
- `apps/web/src/` contains the React dashboard, API client, and component tests.
- `server/app.py`, `server/metrics.py`, `server/worker.py`, and `server/lib.py` implement the MLX transcription service.

Keep modules focused and avoid circular imports. Keep route validation and API documentation in Hono Zod/OpenAPI schemas. The terminal UI is retired; interactive status belongs in React. Use npm workspaces and Turborepo for the JavaScript monorepo.

## Runtime behavior

- The Node control API loads and persists worker nodes in the JSON file selected by `WHISPER_CLIENT_STATE` (default `client/.state/nodes.json`). The UI is the source for adding and removing nodes. Recordings come from `WHISPER_SOURCE_DIR`.
- Worker `/health` responses provide worker capacity and host metrics. Respect the reported capacity when scheduling transcriptions.
- Preserve health polling, retry and recovery behavior, graceful pause/resume, and live file progress.
- The API runs on port 8001 by default. Transcription workers run separately through `server.app:app` and use `WHISPER_WORKERS`.
- Persisted nodes and transcript outputs live under `client/.state/` and `client/transcripts/`; do not commit them.

## Change conventions

- Use TypeScript for the control API and React frontend. Use Python 3.12 for the MLX worker service.
- Keep Node/API and Python worker dependencies separate.
- Run `npm test` and `npm run build` after runtime or UI changes.
- Update `README.md` when setup, API behavior, or user-visible workflows change.
- Do not commit `.env`, credentials, recordings, generated transcripts, or local virtual environments.
