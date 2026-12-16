# P1.9 operations evidence

## Measurements

These measurements use the P0 working tree as the comparison point. P0 had already replaced the original audit’s 41 queue operations with one grouped read, plus a heartbeat read. P1 shares overlapping reads and carries worker activity across processes.

| Acceptance check | P0 control | P1 |
| --- | --- | --- |
| At most five MongoDB reads per fresh collection | 2 | 2 |
| Twenty simultaneous calls to the shared snapshot function | 40 reads | 2 reads, a 95% reduction. All consumers received one result. A later call issued two fresh reads. |
| Worker state samples exported from two independent worker fixture processes | 0 numeric samples | 4 numeric samples for one combined label. Active 1, completed 2, failed 2 and retried 2. |
| Aggregate durations across unequal sample sizes | No worker samples | 40 ms weighted mean and 100 ms maximum from three 20 ms attempts and one 100 ms attempt. |
| Inspect retained dead jobs | 1 | 1 in the video processing queue, including Prometheus output |
| A stale worker disappears from active totals | No worker activity propagated | Forced heartbeat expiry returned unhealthy with zero worker samples. The exporter check rejected a HELP-only worker series. |
| Recover after collection failure | No shared collection | Two concurrent readers observed rejection. With the dependency restored, the next read returned the correct dead count. |

The test monitors MongoDB driver read commands including aggregate, find, count and getMore. Two forked Node processes each write two heartbeats using the real reporting code. The fixture synthesizes worker attempt events without running a media provider. An authenticated local HTTP read verifies the Prometheus response. The missing-sample check also runs through the command-line checker against that listener. No authorization header, provider message or job payload is included in the worker sample.

## Local HTTP exercise

Four independent synthetic accounts each read `/api/v1/auth/me` concurrently for 15 rounds, then again for 15 rounds after recovery. Each request had a six-second deadline. Between rounds the test made the session revocation lookup fail for one request per account. All four returned the intended 503 and all four original sessions continued to work. The test verifies every returned account ID. This exercises a failed dependency without disrupting the host database.

| Run | Successful reads | Expected 503 | Unexpected failures or timeouts | p50 / p95 / p99 in ms |
| --- | ---: | ---: | ---: | ---: |
| P0 control before metrics edits | 120 | 4 | 0 | 146 / 229 / 353 |
| P1 first pass | 120 | 4 | 0 | 82 / 133 / 195 |
| P1 repeat including stricter export checks | 120 | 4 | 0 | 147 / 329 / 382 |
| Clean build and full suite | 120 | 4 | 0 | 75 / 266 / 339 |
| Separate repeat 1 | 120 | 4 | 0 | 74 / 118 / 185 |
| Separate repeat 2 | 120 | 4 | 0 | 78 / 112 / 182 |
| Separate repeat 3 | 120 | 4 | 0 | 89 / 134 / 152 |

The three separate repeats ran sequentially from the clean compiled tree after build activity ended. Their p95 and p99 met the local targets. One median exceeded 80 ms. These were four concurrent synthetic readers of one endpoint. A representative mixed staging workload is still required.

Nearest-rank percentiles use successful client wall times through JSON parsing. The host was running other builds and tests. The repeated run exceeded the preliminary 80 / 200 / 500 ms targets at p50 and p95. The timings do not establish any speed change attributable to metrics work or production capacity. Recheck on isolated staging with a representative traffic mix, deployed indices, repeated warm and cold runs and OS-level device measurements.

## Operation and reproduction

Worker groups report attempt counts and durations on the existing 15-second heartbeat. The API combines only instances active within 60 seconds. Counts can decrease after a restart, shutdown or expiry. The existing `socialsky_worker_jobs_total` name is retained as a gauge. A retry counts once when an attempt beyond the first starts. Provider error text stays out of heartbeats. The stored queue dead count follows the existing job retention interval. Per-process in-flight collection ends on success or error, without an additional time cache.

Run the API and workers at matching versions. An older heartbeat can establish liveness but carries no samples. Use `npm run metrics:check` with the protected local collector configuration after workers report. Inspect `socialsky_service_up{service="worker"}` and the dead counts independently of the sample check.

Run `npm test` with `NODE_ENV=test` and `KRUVIQ_TEST_MONGO_URI` pointing at a disposable loopback replica set. To isolate these checks use `node -r ts-node/register/transpile-only --test --test-timeout=100000 src/tests/operations.test.ts`. The focused run passed both subtests and the outer suite, with no skips. Each run uses a new randomly named test database. No staging or production credentials are needed.
