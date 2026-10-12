# MongoDB-native background jobs

SocialSky background jobs now use MongoDB as the durable queue. The API process creates job documents in the `jobs` collection, and dedicated worker processes claim and execute those documents.

MongoDB Change Streams are used only as a low-latency wake-up mechanism. They are not the queue. If a change stream disconnects, workers continue to recover work through indexed polling for pending jobs and expired leases.

## Runtime processes

- API: `npm start` after `npm run build`.
- Worker: `npm run worker` after `npm run build`.
- Development API: `npm run dev`.
- Development worker: `npm run worker:dev`.

Workers should run as separate PM2 processes, for example:

```js
module.exports = {
  apps: [
    {
      name: 'socialsky-api',
      script: 'dist/server.js',
      instances: 1,
      exec_mode: 'fork',
    },
    {
      name: 'socialsky-worker-media',
      script: 'dist/worker.js',
      instances: 1,
      exec_mode: 'fork',
      env: {
        JOB_MEDIA_CONCURRENCY: '1',
      },
    },
    {
      name: 'socialsky-worker-general',
      script: 'dist/worker.js',
      instances: 2,
      exec_mode: 'fork',
    },
  ],
};
```

Multiple worker processes can run at the same time. Each process has a unique `workerId` made from hostname, process ID, and UUID. Jobs are claimed with a single `findOneAndUpdate()` operation, so two workers cannot own the same job at the same time.

## Job model

The `jobs` collection stores:

- `type`
- `queue`
- `payload`
- `status`
- `priority`
- `attempts`
- `maxAttempts`
- `availableAt`
- `lockedBy`
- `lockedAt`
- `lockExpiresAt`
- `heartbeatAt`
- `completedAt`
- `failedAt`
- `lastError`
- `dedupeKey`
- `metadata`
- `expiresAt`

Completed and dead jobs receive `expiresAt`; active and pending jobs do not. MongoDB TTL cleanup is therefore limited to terminal jobs.

## Migrated job types

| Previous queue | Previous job name | MongoDB job type | Handler |
| --- | --- | --- | --- |
| `video-processing` | `transcode-hls` | `transcode-hls` | HLS media processing |
| `analytics-processing` | `flush-video-views` | `flush-video-views` | Legacy compatibility no-op; views increment directly after MongoDB dedupe |
| `live-analytics` | `flush-live-analytics` | `flush-live-analytics` | Live analytics persistence |
| `live-cleanup` | `cleanup-live-state` | `cleanup-live-state` | In-process live-state cleanup |
| `trending-hashtags` | `recompute-trending-hashtags` | `recompute-trending-hashtags` | Trending hashtag recompute |
| `notification-processing` | `send-push-notification` | `send-push-notification` | Expo push delivery |

`thumbnail-generation` and `feed-refresh` remain visible queue names for metrics compatibility, but no active handler existed for them in the audited code.

## Delivery semantics and idempotency

The job system provides at-least-once delivery. It does not promise exactly-once execution.

Handlers must remain idempotent. Current safeguards include:

- deterministic `dedupeKey` values for video processing, live cleanup, live analytics windows, view-flush windows, and recurring hashtag slots;
- existing notification duplicate checks before push jobs are created;
- atomic job ownership through `lockedBy` and `lockExpiresAt`;
- retry-to-dead-letter behavior after `maxAttempts`.

## Retries, leases, and recovery

When a worker claims a job, it atomically sets:

- `status = processing`
- `lockedBy`
- `lockedAt`
- `lockExpiresAt`
- `heartbeatAt`
- `attempts + 1`

Long-running handlers heartbeat periodically. If a process crashes, another worker can reclaim the job after `lockExpiresAt`.

Failed jobs retry with exponential backoff:

- base delay: `JOB_RETRY_BASE_DELAY_MS`
- maximum delay: `JOB_RETRY_MAX_DELAY_MS`
- maximum attempts: `JOB_MAX_ATTEMPTS`

After attempts are exhausted, the job moves to `dead`.

## Required environment

```env
JOB_SYSTEM=mongodb
JOB_CONCURRENCY=10
JOB_MEDIA_CONCURRENCY=1
JOB_ANALYTICS_CONCURRENCY=5
JOB_NOTIFICATION_CONCURRENCY=20
JOB_CLEANUP_CONCURRENCY=3
JOB_LEASE_MS=120000
JOB_HEARTBEAT_MS=30000
JOB_RECOVERY_INTERVAL_MS=5000
JOB_SCHEDULER_INTERVAL_MS=60000
JOB_MAX_ATTEMPTS=3
JOB_MEDIA_MAX_ATTEMPTS=3
JOB_RETRY_BASE_DELAY_MS=5000
JOB_RETRY_MAX_DELAY_MS=60000
JOB_RETENTION_DAYS=7
```

`JOB_HEARTBEAT_MS` must be lower than `JOB_LEASE_MS`.

## MongoDB deployment requirement

Change Streams require a MongoDB replica set or a compatible managed deployment. Atlas already provides this. For a self-hosted single-node development deployment, start MongoDB as a replica set and initialize it:

```bash
mongod --replSet rs0 --bind_ip_all
mongosh --eval "rs.initiate()"
```

The recovery polling loop still finds pending and stale jobs, but change-stream wakeups will not work on a standalone MongoDB process.

## Adding a new job type

1. Add a constant in `src/jobs/constants/job-types.ts`.
2. Add a typed payload in `src/jobs/types/job.types.ts`.
3. Add a handler in `src/jobs/handlers`.
4. Register the handler in `src/jobs/handlers/index.ts`.
5. Add the type to the appropriate worker group in `src/jobs/infrastructure/worker-manager.ts`.
6. Enqueue through `jobService.enqueue()` or the compatibility `queueService`.
7. Add idempotency rules and a deterministic `dedupeKey` when duplicate side effects are possible.

## Monitoring

`/health/metrics` and `/metrics` expose job queue counts, oldest waiting/active age, latest failed job metadata, and worker lifecycle counters. Sensitive payload data is not logged by the job infrastructure.
