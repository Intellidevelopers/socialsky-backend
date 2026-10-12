# Current SocialSky backend audit

Date: 2026-10-12

The backend now starts without an external cache service. `src/server.ts` connects MongoDB, initializes Socket.IO, mounts API routes, and starts optional MongoDB-native queue workers. `src/worker.ts` connects MongoDB and runs the worker manager.

## Current strengths

- MongoDB-native jobs remove the need for a separate queue broker.
- Expiring correctness state has moved to MongoDB TTL collections.
- View counts increment directly after MongoDB dedupe succeeds.
- Live analytics persistence remains asynchronous through MongoDB jobs.
- Prometheus metrics expose API, database, cache, queue, worker, socket, and playback telemetry.
- Socket.IO runs with the default in-memory adapter.

## Current limits to validate

- Process-local live/socket state is per-instance. Multi-instance production should use sticky sessions or add a reviewed shared socket transport.
- Process-local hot caches are best-effort and may miss after restart, which is acceptable because MongoDB remains the source of truth.
- Staging smoke, MongoDB explain-plan, and load-test evidence should be refreshed after each architecture phase.
