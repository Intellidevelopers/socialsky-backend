# Expiring state audit

Date: 2026-10-12

The backend no longer depends on an external cache service. Correctness-sensitive expiring state is stored in MongoDB TTL collections, while safe hot-path hints use process-local memory.

## MongoDB TTL state

- OTP records.
- Token blacklist records.
- Rate-limit windows.
- View dedupe records.
- Share dedupe records.
- Playback telemetry idempotency records.

## Process-local state

- Feed and post hot caches.
- Chat online-presence hints.
- Live stream active participants, viewer buffers, likes, gifts, and throttled leaderboard snapshots before persistence.

Process-local state must be treated as disposable. MongoDB remains the source of truth for durable counters, analytics, posts, users, notifications, and jobs.
