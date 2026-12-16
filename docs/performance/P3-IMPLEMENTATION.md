# Kruviq P3 implementation and verification

## Outcome

P3.1 addresses a reproduced delivery gap. P3.2 addresses a reproduced empty Home page. Both server experiments are disabled by default. P3.3 is an isolated development and test pilot. It is excluded from the shipping app and public API. P3.4 improves foreground recovery in the existing opt-in multipart flow. No new service, package, native scheduler or public LIVE route was added. Deployment, production data changes and commerce remain outside these checks.

The starting point was the uncommitted [P2 working state](P2-IMPLEMENTATION.md) on API `e594200` and mobile `ce6d885`. Checking out those revisions alone will not reproduce the baseline. Measurements use synthetic accounts and media, loopback HTTP and a disposable MongoDB 8.2.6 replica set on Windows. See [machine-readable results](p3-results.json).

| Item | Acceptance test | Baseline | P3 observation |
| --- | --- | --- | --- |
| [P3.1 cross-process delivery](P3-REALTIME.md) | Exactly one alert per authorized connection, no unrelated delivery | Local 1, remote 0, unrelated 0 | Local 1, remote 1, unrelated 0. Recovered one missed alert on restart. Both idle revocations disconnected |
| P3.1 reconnect | A failed policy read closes affected transports. A valid client recovers, a revoked client stops | Two identical messages caused two unread increments. A reconnect made zero recovery reads | One unread increment. One coalesced refresh after a transient outage. Zero unverified deliveries. Revoked clients did not retry |
| [P3.2 Home](P3-RANKING.md) | Return 20 eligible posts without bypassing privacy or changing a full control page | 0 in the saturated window despite 100 eligible posts | 20 posts, 20 creators, 20,833 bytes. Rebuilding vs reusing the same reserve took 13 vs 11 reads and 81.12 vs 76.99 ms p95 across 30 pairs. A normal full page remained at 10 reads |
| P3.2 learned comparison | Require held-out relevance lift and enforce safety, diversity, byte and latency limits | Version 4 rules, 25% on constructed labels | Offline challenger reached 75% on those labels. Negative controls failed as expected. No real relevance claim. Serving still uses version 4 |
| [P3.3 LIVE](P3-LIVE.md) | Deny unauthorized publishing. Exercise reconnection, moderation and final counts | Missing configuration could report success. 3,600 s tickets with client administration or data permissions | Missing configuration fails closed. 90 s tickets, no client administration or data grants. 3 distinct, 2 peak, 0 remaining and 1 durable final record in the backend scenario |
| P3.4 interrupted upload | Recover a newly submitted multipart post in the foreground with the same key and no duplicate parts | 0 of 3 automatic completions in the store fixture | 3 of 3. Quick-return cases at 10%, 50% and 95% each issued exactly 20 unique PUTs and one completion in the separate native adapter fixture |

The two LIVE scenarios have different populations. The separate mobile/API probe used one host and one viewer, made 20 authenticated HTTP requests and reconciled one distinct viewer and zero remaining. Its simulated host requested two tracks and the viewer zero. A production media server, native SDK binding, multi-device test, demand, moderation staffing, privacy review, provider revocation and invoice-based cost are outstanding. The synthetic cost check verifies the arithmetic only. Existing LIVE, gifts and payment containment remains in effect.

## Build and regression gates

| Gate | P2 | P3 |
| --- | ---: | ---: |
| Backend automated tests | 127 | 134 |
| Mobile automated tests | 78 | 102 |
| Additional cross-project probes | — | 2 |
| Failures, cancellations, skips in the final runs | 0 | 0 |
| Backend build, mobile typecheck, Android Hermes export | Pass | Pass |
| Export files | 48 | 48 |
| Export bytes | 14,757,214 | 14,775,289 |
| Hermes bytes | 8,886,355 | 8,904,430 |
| Bundled video fixture bytes | 0 | 0 |

A clean offline install with Node 22.23.4 and npm 10.9.9 installed 351 backend packages. SHA-256 comparison matched all 347 source, script, manifest and TypeScript configuration files in the final test workspace. A clean build compiled the implementation. Two overlapping runs exposed the same race in the new test when a message was deleted before remote delivery. The test now waits for both authorized clients to observe the inserts before requesting deletion. The final suite recompiled all TypeScript, including that ordering check. No application permission was relaxed.

On mobile the export grew by 18,075 bytes (0.12%). This is an export-size measurement. Physical-device launch, memory, frame timing and battery remain unmeasured. The mobile repository contains `docs/mobile-p3.md` and `docs/p3-live.md` with the device gates and detailed test scenarios.

## HTTP regression check

The existing operations workload sends 120 successful authenticated reads for four accounts and four deliberate session-store failures per run. Each expected error must return HTTP 503. Every account must receive its own data. The ordinary path uses the default switches. These timings include HTTP and database work and do not estimate change stream throughput.

| Run | P2 p50 / p95 / p99 ms | P3 p50 / p95 / p99 ms |
| --- | --- | --- |
| Combined | 114 / 234 / 309 | 122 / 309 / 390 |
| Separate 1 | 93 / 129 / 198 | 111 / 187 / 323 |
| Separate 2 | 96 / 150 / 255 | 122 / 207 / 303 |
| Separate 3 | 65 / 113 / 167 | 104 / 199 / 215 |

The provisional p50, p95 and p99 limits are 80, 200 and 500 ms. The three sequential runs met them in 0, 2 and 3 runs respectively. Earlier overlapping runs measured 183 / 324 / 360 and 146 / 301 / 472 ms. Keep the latency gate open. Concurrent work on this host varied between runs. These small samples cannot establish capacity or attribute a speed change to P3.

For a same-host comparison, the retained P2 and P3 builds ran the identical operations test sequentially on the same loopback database service in P2, P3, P3, P2 order. Each invocation used fresh fixtures. All four passed functional checks including the deliberate outage.

| Order | P2 p50 / p95 / p99 ms | P3 p50 / p95 / p99 ms |
| --- | --- | --- |
| P2 then P3 | 117 / 222 / 295 | 106 / 194 / 251 |
| P3 then P2 | 108 / 202 / 291 | 110 / 405 / 451 |

The operations test, auth middleware, auth controller, service, repository and rate limiter were byte-identical in the two source copies. The token blacklist now exports the existing digest function. These two pairs provide context for host variability. They do not establish superiority. Profile the authentication reads under representative staging load before rollout.

## Rollout controls

These are proposed trial controls. No calendar rollout or production change is scheduled.

| Control | Owner and review date | Expansion and rollback |
| --- | --- | --- |
| `SOCKET_COMMITTED_RELAY=false` | Realtime, 15 January 2027 | Test a compatible API fleet and clients, including the oldest supported binary, against replica failover and real traffic first. Any unauthorized delivery, missed recovery or sustained lag blocks rollout. Drain to one healthy API node before disabling the relay and restarting |
| `RANKING_PUBLIC_RESERVE=false` | Recommendations, 15 January 2027 | Measure real short-page incidence and refill overhead first. Route back to control on safety, diversity, latency or byte regression. Affected continuations use the existing reset response. The model is offline only |
| LIVE factory unmounted | LIVE and Trust & Safety, before any device trial | Production construction is rejected. Stop admissions and close rooms on any role, revocation, counting or moderation failure. No promotion without all open gates and a sustainable approved cost |
| Existing mobile multipart opt-in | Mobile Media, before beta expansion | Keep interrupted drafts and keys. Revert to manual continuation for unintended sends or duplicate transfer. Measure paired success and battery before considering any scheduler |

Both new server flags expire as trial candidates on the review date unless the owners renew them with evidence. The dates are review checkpoints, with no code timer or automatic promotion. No public database migration is required. The isolated LIVE harness needs its own sparse unique index, detailed in the pilot report.

## Reproduce

Use a clean checkout copy so the build does not replace the output of a running API. Install from the lockfile and provide FFmpeg and FFprobe on PATH or through `FFMPEG_PATH` and `FFPROBE_PATH`. Substitute the local test replica port. Run the server commands from the API root and follow the mobile report for export and integrated checks.

```powershell
$env:NODE_ENV = 'test'
$env:KRUVIQ_TEST_MONGO_URI = 'mongodb://127.0.0.1:47635/?replicaSet=rs0'
npm ci --offline --no-audit --no-fund
npm run build
npm test
1..3 | ForEach-Object { node --test --test-timeout=90000 dist/tests/operations.test.js }
```

