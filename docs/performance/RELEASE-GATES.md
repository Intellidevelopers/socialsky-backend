# Kruviq release checks after P3

## Scope and decision

This comparison starts with the [uncommitted P3 state](P3-IMPLEMENTATION.md) on Windows, Node 22.23.4 and MongoDB 8.2.6. The earlier compiled P3 tree was retained for comparison. The candidate was installed offline from the lockfile in a separate directory. All 353 backend source, script, manifest and TypeScript configuration files matched the working tree byte for byte. No production account, storage bucket or external media provider was used. No dependency, public route or background permission was added.

The functional acceptance checks below are local. Keep the recommendation reserve and committed relay disabled by default, the learned challenger offline, and the LIVE pilot outside production. Real traffic, device and service evidence remains outstanding. No release or deployment was requested.

## Authenticated profile latency

The failing workload was four simultaneous authenticated readers of `GET /api/v1/auth/me`. The `/users/me` alias uses the same code. The original critical path involved three successive groups of database calls. Two fresh session and token reads were followed by a profile read, followed by two relationship counts, a total-likes aggregation and a full count of active stories. This made seven database commands per response. Database round trips, document hydration and driver scheduling all contribute to application latency. A single slow command in a parallel group delays the whole reply.

### Changes and acceptance

- Verify HS256 on every request using the process signing key, initialized once as a key object. Read both the revoked-token record and the minimum account and device fields on every request. The session lookup now uses a lean result. A missing historical token version keeps the schema default of 1. A malformed version, revoked device, invalid account or inactive session never proceeds to the owner profile. No session, badge or profile result is cached across requests by this work.
- After authorization, fetch the allowlisted user fields and all four indexed lookups in one aggregate. Each lookup produces at most one small row. Follower counts and likes remain exact. Only the first matching story is needed. This reduces the application path to **three commands in two groups**, saving four commands per read. It does not make exact counts constant-time for accounts with many followers or posts.
- The new HTTP regression test verifies both aliases, an account written before token versioning, changes to follows and likes, deleted posts, expired, archived and deleted stories, no credential fields and immediate revocation. MongoDB execution statistics showed four indexed lookups, zero collection scans and just one examined story document with 100 active stories. The initial implementation omitted the legacy `_id` during hydration. The explicit projection and both alias tests now cover it.
- The ranking route under `/posts` also checked each session twice. It now uses the same protected router as the other aliases, removing two database reads. Revoked credentials return 401 on all five tested paths.

### Timings

The latency budgets are p50 at most 80 ms, p95 at most 200 ms and p99 at most 500 ms. HTTP timings include body consumption and JSON parsing. All timing columns are in milliseconds. The four accounts must receive the right records and counts. Percentiles use nearest rank. The runs use independent synthetic fixtures on the same host. Host load can vary, and these numbers do not establish production capacity.

### Original operations test

| Run | P3 p50 / p95 / p99 | Candidate p50 / p95 / p99 |
| --- | --- | --- |
| Combined | 122 / 309 / 390 | 48 / 73 / 114 |
| Separate 1 | 111 / 187 / 323 | 38 / 68 / 125 |
| Separate 2 | 122 / 207 / 303 | 42 / 58 / 117 |
| Separate 3 | 104 / 199 / 215 | 47 / 78 / 117 |

The P3 column is the recorded baseline. Each run uses four accounts, 120 successful reads and four intentional failures. All four new runs returned the correct account on **480/480 reads** and HTTP 503 with the expected error code on **16/16 induced failures**. The candidate met all three provisional timing limits in **4 of 4 runs**. The isolated runs took place after the builds and test suites. The combined run includes other test activity.

### Same-host comparison with command tracing

The separate script performs three warmup rounds followed by 30 rounds with four readers for each scenario. Each run covers 120 empty and 120 active profile responses. Each active account has 60 live and 5 deleted posts with two likes each, five follow relationships split by direction and ten stories, active for two accounts and archived for the others. All counts and identities are asserted. These measurements are independent of the operations test and use real HTTP against fresh loopback fixtures. The first pair was measured during development. The last two pairs use the retained P3 build and the final clean build in opposite orders.

| Order | Build | Empty p50 / p95 / p99 | Active p50 / p95 / p99 | Active Node CPU ms per 120 |
| ---: | --- | --- | --- | ---: |
| 1 | P3 | 98.32 / 153.26 / 156.79 | 112.74 / 226.75 / 421.64 | 3484 |
| 2 | candidate | 52.67 / 71.01 / 205.63 | 45.48 / 54.57 / 57.95 | 1953 |
| 3 | candidate | 41.13 / 58.22 / 66.89 | 38.99 / 49.7 / 64.39 | 1891 |
| 4 | P3 | 68.34 / 87.21 / 94.3 | 49.93 / 61.85 / 64.12 | 2234 |
| 5 | P3 | 63.27 / 82.42 / 84.89 | 54.96 / 69.73 / 74.1 | 2453 |
| 6 | candidate | 37.44 / 50.36 / 52.15 | 30.85 / 42.15 / 46.51 | 1578 |

The medians of the three active-run percentiles were **54.96 / 69.73 / 74.1 ms** on P3 and **38.99 / 49.7 / 57.95 ms** on the candidate. This is a 29% reduction in the median and 29% at p95 for that comparison. Each of the three runs has equal weight in that summary. The response bodies averaged 416 bytes in the empty case and 417.5 bytes in the active case for both builds. Each 120-read run used 840 database commands before and 360 after. The number of commands stays fixed even when timing varies. The CPU measurement includes both the test client and API process. It excludes the database.

### Large profiles and database time

The next comparison keeps three of the four accounts unchanged. The fourth has 10,000 followers, 1,000 follows, 1,000 live posts, 10,000 likes and 1,000 watch history entries. Each invocation checked 30 large profile and 90 ordinary profile reads, including the exact totals. Both builds averaged 419.75 response bytes. These runs were separate from the measurements above.

| Order | Build | Large p50 / p95 / p99 | Others p50 / p95 / p99 | Driver command p95 |
| ---: | --- | --- | --- | ---: |
| 1 | P3 | 79.84 / 100.34 / 103.57 | 78.57 / 98.88 / 103.33 | 32 |
| 2 | candidate | 58.02 / 116.69 / 135.39 | 38.61 / 76.81 / 102.71 | 35 |
| 3 | candidate | 45.1 / 96.16 / 108.88 | 30.96 / 71.56 / 81.03 | 28 |
| 4 | P3 | 65.03 / 85.53 / 88.1 | 64.17 / 85.08 / 89.23 | 26 |

The large account's median improved in both pairs. Its p95 was worse in both. For the larger fixture, MongoDB examined 10,001 and 1,001 index entries for the two counts without fetching follow documents. It still read 1,000 posts to compute exact likes and one story for presence. Combining the operations removes application round trips but runs the four lookups in sequence.

To reduce sensitivity to background load, a separate experiment alternated P3, the candidate and a variant which ran the follower count in parallel with the remaining lookups. Each variant read the same database through its own authenticated HTTP requests. All six orderings ran once for warmup and then 17 times each. This gives 102 large and 306 other requests per variant. Each response had to match the identity, counts and story status. This experiment used a test-only resolver override for the split count. No extra route or flag was added to the service.

| Build | Large p50 / p95 / p99 | Others p50 / p95 / p99 | Commands per read | Driver aggregate p95 |
| --- | --- | --- | ---: | ---: |
| P3 | 64 / 137.7 / 158.24 | 62.34 / 133.68 / 156.19 | 7 | 36 |
| Candidate | 54.35 / 107.81 / 121.35 | 35.17 / 70.77 / 85 | 3 | 45 |
| Separate follower count | 46.06 / 91.11 / 108.77 | 40.98 / 90.14 / 109.24 | 4 | 32 |

The interleaved results favor the candidate over P3 for both groups. The separate count improved large profile p95 by 16.70 ms against the candidate but added 19.37 ms at p95 for the other readers and 408 database requests. Keep the three-command path. The sequential comparisons above show why a repeatable large-account improvement still needs staging evidence.

**The 25 ms database target remains open.** With the original active fixture, command p95 across the three candidate runs ranged from 12 to 18 ms. In the larger alternating test, combined command p95 reached 34 ms and aggregate p95 reached 45 ms. The driver times include scheduling and transport. The mix of operations changes across versions. Measure individual query shapes on staging with real account distributions, queue and pool wait times and per-cohort HTTP percentiles. Do not infer production performance from these local measurements or introduce delayed counts without checking accuracy and update costs.

### Home latency

Five synthetic pages during initial focused testing reached 265.83 ms service p95, above 200 ms. The same five-page check in the full suite recorded 173.42 ms. Five samples make the highest observation the p95. Treat this as an open staging check. The separate 30-pair, identical-results timing exercise measured 60.80 ms p95 rebuilding the public pool and 54.64 ms reusing it. This test does not measure the real incidence of underfilled pages or establish a case for enabling the optional reserve.

## Automated verification

| Check | Result |
| --- | --- |
| Clean API build and tests | 138 passed |
| Mobile tests, typecheck and Android export | 109 passed |
| Cross-project authentication, LIVE and interrupted multipart checks | 3 passed |
| Separate three-member replica failover drill | 1 passed |

There were no failures, cancellations or skips in the final suites. Repeat measurements are excluded from the total of 251. The Android export grew from 14,775,289 to 14,775,956 bytes (+667). Hermes accounted for 8,905,097 bytes. All 48 files passed the inventory gate and zero demo video bytes shipped in the export.

## Other release checks

| Area | Verified change | Remaining release evidence |
| --- | --- | --- |
| Mobile | Account starts with two data requests instead of four. Loading Favorites brings the cumulative total to three instead of five. Concurrent reads of a profile and badge each fell from three to one. Grid rows render while the profile request is stalled | Measure usable start, first frame, memory growth and stale-state recovery on actual low-memory Android devices. Use `docs/mobile-release-gates.md` in the mobile repository |
| [Home and ranking](RELEASE-RANKING.md) | Home's 20-item response fell from 23,690 to 20,609 bytes. Following fell from 23,654 to 20,579. Opt-in compact pages preserve content and cursors. Five aliases rejected revoked sessions. Bounded metrics now show short and empty page incidence, refill outcome, p95 time and bytes | Verify real incidence, account skew, low-memory outcomes and relevance judgments before enabling the reserve or promoting the offline model |
| [Realtime](RELEASE-REALTIME.md) | Two devices received all 20 receipts each. Matched batching reduced 180 finds to 9. A three-member replica drill with API connection settings used 18 finds, elected a primary in 6,656 ms and recovered delivery in 6,733 ms. Both revoked sessions closed. No unrelated deliveries | Repeat with the oldest supported signed build, regional latency, real traffic and a partition long enough to exhaust history |
| [LIVE](RELEASE-LIVE.md) | Revoking one viewer left 2 of 2 present before the fix and 1 of 2 after sync. The simulated provider removed replayed admission. Revoking the host closed the room | Controlled physical host and viewer builds, real provider revocation, moderation capacity, retention, demand and cost per viewer-minute. The public release still excludes LIVE |
| Upload | Two simulated restarts, one accepted PUT whose reply was lost and one lost publication acknowledgement. The real HTTP client and API transferred 10,485,777 bytes in three PUTs with one promotion, one private post and one job | Real object storage and device termination, battery, duplicate bytes, cellular policy and beta completion. Keep the conditional OS scheduler deferred |

## Rollback

The profile change needs no schema migration and introduces no cache. If legacy field parity, query plans or latency regress on representative accounts, restore the prior owner resolver while keeping all session checks. On mobile, remove the compact opt-in or disable the affected request sharing path if a stale result is observed. Keep the existing session boundaries. The [P3 switch owners and safeguards](P3-IMPLEMENTATION.md) still apply. Stop a controlled trial on any audience or revocation failure.

## Reproduction

Use a disposable loopback replica named `rs0`, substituting its port below. Start from a clean API copy. FFmpeg and FFprobe are required by the full suite. The profiling script resolves the compiled API from the working directory, so the same script can compare two existing compiled roots. The instrumented probe creates and drops only a uniquely named test database. Avoid other heavy processes during timing runs.

```powershell
$env:NODE_ENV = 'test'
$env:KRUVIQ_TEST_MONGO_URI = 'mongodb://127.0.0.1:47636/?replicaSet=rs0'
npm ci --offline --no-audit --no-fund
npm run build
npm test
$env:KRUVIQ_CHECK_PROFILE_BUDGET = '1'
node scripts/measure-profile.cjs
$env:KRUVIQ_PROFILE_SKEW = '1'
node scripts/measure-profile.cjs
1..3 | ForEach-Object { node --test --test-timeout=90000 dist/tests/operations.test.js }
$env:KRUVIQ_RESERVE_BENCHMARK = '1'
node --test --test-timeout=90000 dist/tests/ranking-reserve.test.js
```

Enable `KRUVIQ_CHECK_PROFILE_BUDGET` only for a candidate. It enforces three commands per read and all three HTTP percentile limits for each measured group. On the final run both fixtures passed. Omit the switch when recording a baseline. The skew and budget switches were added to the standalone probe after the full suite, with no application changes. The results file contains the source digests before and after that script extension. The separate alternating comparison used the two retained compiled copies. Its replay script, `profile-alternating.ps1`, is saved with those local builds in the audit checks directory.

Follow the realtime report for the separate three-member failover drill. Run `npm test`, `npm run typecheck` and `npm run export:android` with the mobile test configuration and follow `docs/mobile-release-gates.md` for the cross-project checks. The [results file](release-gates.json) retains per-run timings and test counts.

