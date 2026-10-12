# SocialSky target architecture

SocialSky remains a modular Node.js/TypeScript monolith with separately scalable MongoDB-backed workers. MongoDB owns durable data, expiring coordination records, idempotency windows, job state, and analytics persistence. Process-local memory is used only for safe performance hints and short-lived socket/live state.

## Runtime ownership

- Express owns HTTP routing, validation, response envelopes, auth, and request metrics.
- MongoDB owns users, posts, media contracts, feeds, jobs, TTL records, live analytics, playback telemetry, notifications, and moderation data.
- MongoDB Change Streams wake workers quickly; indexed polling keeps workers reliable when streams reconnect.
- Socket.IO owns app events and user rooms inside each API process.
- LiveKit owns media transport.
- Object storage/CDN owns uploaded media, HLS playlists, and segments.

## Expiring state

Expiring state should use MongoDB TTL collections when correctness matters:

- OTPs.
- Token blacklist entries.
- Rate-limit windows.
- View dedupe records.
- Share dedupe records.
- Playback telemetry idempotency records.

Process-local memory is acceptable only when loss does not break correctness:

- Short-lived feed and post hot caches.
- Online presence hints.
- Live viewer buffers before the next persistence flush.
- Socket adapter counters.

## Horizontal scale notes

The current no-external-cache design is reliable for a single API process and multiple MongoDB worker processes. For multiple API instances, deploy with sticky sessions for Socket.IO rooms or add a deliberate shared socket transport later. Do not add a new cache or pub/sub dependency implicitly; it should be a reviewed architecture change.
