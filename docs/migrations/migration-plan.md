# SocialSky backend migration plan

Date: 2026-10-12

The backend is now designed to run without an external cache or pub/sub dependency. MongoDB remains the durable source of truth, MongoDB TTL collections hold expiring operational records, MongoDB-native jobs handle background work, and process-local maps cover best-effort hot state such as socket presence and live-room counters.

## Completed direction

- API and worker processes connect only to MongoDB plus required product integrations.
- Background jobs are persisted in MongoDB with atomic claiming and Change Stream wakeups.
- OTP, token blacklist, rate-limit windows, share dedupe, and view dedupe use MongoDB TTL collections.
- Feed page caches and post-detail hot caches are process-local optimizations that can be safely missed.
- Socket.IO uses the default in-memory adapter.
- Live viewer counts, participants, likes, gifts, and leaderboard snapshots are maintained in process memory and persisted back to MongoDB through existing live analytics jobs.
- Prometheus and health metrics report API, MongoDB, cache, queue, worker, socket, and playback telemetry.

## Remaining production validation

- Run the smoke harness against a staging API with MongoDB, object storage, LiveKit, and worker processes enabled.
- Capture MongoDB explain plans for high-traffic feed, post, live, search, notification, and playback telemetry queries.
- Run load tests for feed pagination, signed uploads, HLS processing, socket fanout, live join/leave bursts, and playback telemetry ingestion.
- Confirm that multi-instance deployments use either sticky sessions or a future shared socket transport if cross-instance room fanout is required.
