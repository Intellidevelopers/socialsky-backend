# Performance baseline

Date: 2026-10-12

The performance baseline tracks the no-external-cache backend design.

## Metrics surfaces

- API request count, failures, and latency.
- MongoDB query count, failures, and latency.
- Process-local cache operations.
- MongoDB job queue depth, worker completions, retries, failures, and durations.
- Socket connections, authenticated sockets, auth failures, and emitted events.
- Playback telemetry ingestion, duplicate events, startup latency, buffering, and playback errors.

## Validation checklist

1. Run `npm run typecheck`.
2. Run `npm test`.
3. Start API and worker processes against staging MongoDB.
4. Run `npm run metrics:check` against the running API.
5. Run `npm run failure:smoke` for controlled MongoDB job worker, object-storage, transcode, partial-upload, socket reconnect, and duplicate telemetry drills.
6. Capture MongoDB explain plans for feed, search, live, notification, and playback telemetry queries.
