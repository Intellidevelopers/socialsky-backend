# Load test harness and results

Date: 2026-10-05

This repo now includes a lightweight HTTP load smoke harness:

```bash
npm run load:smoke
```

Default settings:

- `BASE_URL=http://localhost:8080`
- `DURATION_SECONDS=30`
- `CONCURRENCY=10`

Authenticated scenarios are enabled when `AUTH_TOKEN` is present:

```bash
$env:BASE_URL="http://localhost:8080"
$env:API_PREFIX="/api/v1"
$env:AUTH_TOKEN="<jwt>"
$env:POST_ID="<existing-post-id>"
npm run load:smoke -- --out docs/performance/load-smoke-report.json
```

Write-heavy scenarios are opt-in so routine smoke runs do not mutate likes, bookmarks, shares, live joins, or view counters by accident:

```bash
$env:ENABLE_WRITE_SCENARIOS="true"
$env:POST_ID="<existing-post-id>"
$env:LIVE_STREAM_ID="<existing-live-stream-id>"
npm run load:smoke -- --out docs/performance/load-smoke-write-report.json
```

Signed-upload URL load is also opt-in because it requires working R2 credentials:

```bash
$env:ENABLE_UPLOAD_SCENARIOS="true"
npm run load:smoke -- --out docs/performance/load-smoke-upload-report.json
```

## Covered scenarios

Always included:

- `GET /health`
- `GET /health/metrics`

Included when `AUTH_TOKEN` is set:

- `GET /api/v1/ranking/for-you?limit=12`
- `GET /api/v1/ranking/following?limit=12`
- `GET /api/v1/posts?limit=12&reelsOnly=true`
- `GET /api/v1/live?limit=20`
- `GET /api/v1/chat?limit=20`
- `GET /api/v1/chat/:chatId/messages?limit=20` when `CHAT_ID` is set
- `GET /api/v1/notifications?limit=20`
- `GET /api/v1/notifications/unread-count`
- `GET /api/v1/search?q=<query>&limit=12`
- `GET /api/v1/search/autocomplete?q=<query>&limit=12`
- `GET /api/v1/search/trending`

Included when `ENABLE_WRITE_SCENARIOS=true` and the needed IDs are set:

- `POST /api/v1/posts/:postId/view`
- `POST /api/v1/posts/:postId/like`
- `POST /api/v1/posts/:postId/bookmark`
- `POST /api/v1/share/intent`
- `POST /api/v1/share/completed`
- `POST /api/v1/playback-telemetry/events`
- `POST /api/v1/live/:id/join`
- `POST /api/v1/live/:id/leave`
- `GET /api/v1/live/:id/comments?limit=20`

Included when `ENABLE_UPLOAD_SCENARIOS=true`:

- `POST /api/v1/posts/uploads/signed-url`

The script reports request count, failure count, error rate, status-code counts, and p50/p95/p99 latency by scenario and by scenario group. It exits with code `2` when more than one percent of requests fail.

Run `npm run metrics:check` after load tests to verify that the production scrape endpoint still exposes the expected series.

## Current local status

The harness has been implemented and syntax-checked. It was not executed against a running backend in this workspace during this turn.
