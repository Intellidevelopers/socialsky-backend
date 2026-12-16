# P3.2 · Home recommendations

## Decision criteria set before the comparison

The production control is `RANKING_CONFIG.feedAlgorithmVersion = 4`. The first question is whether the bounded pipeline can return 20 different visible posts when at least 20 are available. The stress case puts 100 newer, more popular friends-only posts ahead of 100 eligible public posts, with no follow relationship. The ordinary control removes the inaccessible rows. Keep the ordinary first page, all existing audience checks, caller-selected pins, prior cursor support and wire schema. Require zero blocked, hidden, deleted, inaccessible or failed posts, no duplicates, first-page body at most 35,000 bytes on this fixture, and no additional reads on a full first page. Compare the first and warm reads, including database work. Track the audit budgets of 100 ms p95 for the rank phase and 200 ms for server reads. Local host timings are descriptive.

For a learned challenger, the local test is a **shadow replay only**. Train on prior labeled examples. Reserve later disjoint viewers as a chronological holdout. Use at most the same 150 eligible candidates. Compare the mean fraction of answered binary relevance labels marked yes among the first 20 for each viewer, with complete judgments in the synthetic replay. Require at least five percentage points of lift, no loss of distinct creators, no higher top-creator share, zero prohibited or repeated posts, p95 under the ranking budget and no larger p95 metadata. Run a null comparison and deliberately harmful cases. A synthetic pass cannot enable serving.

A release needs separate evidence for real viewers. Survey a random sample of qualified impressions for relevance. Monitor response propensity, distinct exposure, hides, blocks, reports, playback failures, low-memory Android performance and session data. Run A/A first, estimate variance and fix a viewer-level sample size before collecting the holdout. The lower 95% bound on improvement must exceed five points, with the same guardrails for the low-memory group and overall. Withhold advancement for missing coverage or guardrail failures. Keep diagnostic playback consent separate from relevance surveys and never treat missing feedback or network failure as a negative label.

## What changed and why

The [P1 control](P1-RANKING-DATA.md) already scored 150 candidates at 7.21 ms p95 in a repeat run. [P2 discovery](P2-DISCOVERY.md) measured Explore separately. Home had a different issue. The bounded fresh, popular and fallback reads could all pick the same inaccessible audience, leaving a viewer with zero items despite ample eligible content. The regression test failed on that input before the change.

The optional reserve appends only to a short, exhausted, authenticated first page of For You. It leaves scoring, pins, debugging, other feeds and ordinary full pages alone. Its first caller builds a public candidate pool from up to 75 recent and 75 popular rows. Each database aggregation has a 100 ms server execution limit. The pool interleaves both sources, deduplicates and gives each creator a turn before repeats. One process caches at most 150 post IDs for 30 seconds using the existing bounded cache. The extra pool is a second bounded look after scoring. It adds no new service, job or mobile request.

For each viewer the refill omits the current list, pin and recent watches. The normal feed reader rechecks current audience, negative feedback, deletion and media state before delivery and on continuation. Its failures during refill preserve the original page. Revocation cases cover both directions of blocking, private posts and accounts, deletion, failed media and viewer-specific hides after the pool was cached. Tests also exercise a partial pinned result, a failed rebuild, rehydration failure, a duplicate-free second page, rollback and recovery.

## Local measurements on 16 December 2026

Node 22.23.4, disposable loopback MongoDB replica, synthetic posts. Reads count Mongoose find, findOne and aggregate operations. Size is UTF-8 JSON for the ranking service response including the cursor, before HTTP framing and compression.

| Scenario | Rows | Creators | Reads | Bytes |
| --- | ---: | ---: | ---: | ---: |
| Ordinary, reserve off or on | 20 | 20 | 10 | 20,833 |
| Inaccessible window, before and with reserve off | 0 | 0 | 6 | 46 |
| Same window, first build | 20 | 20 | 13 | 20,833 |
| Same window, second viewer reusing IDs | 20 | 20 | 11 | 20,833 |

The ordinary response had identical ordered items. Eight overlapping pool builds issued two aggregate calls in total. A refill costs five more reads on a hit than the empty response. Measure that trade-off against recovered impressions before enabling it widely.

| Same 20 results on the stress case | Service p50 | p95 | p99 |
| --- | ---: | ---: | ---: |
| Rebuild each time | 73.41 ms | 81.12 ms | 81.58 ms |
| Reuse the prepared IDs | 63.87 ms | 76.99 ms | 78.50 ms |

After three warmups per mode the harness alternated order over 30 pairs and asserted equal ordered items. Timing includes database work and JSON size measurement. Percentiles are nearest rank, so p99 here is the slowest sample. This compares two ways to return the same results. It cannot predict production API latency, device performance or actual incidence of these windows.

## Offline replay

A small pointwise logistic model fits nine existing pre-exposure signals with an intercept and 24 fixed gradient steps, weighting viewers equally. Both arms keep version 4 negative feedback, cold-start exploration and the same ordering and diversity code. Holdout judgments are used only for evaluation. Each arm alternates going first. The API never loads the model. The command emits only summary metrics and gate failures.

The engineered check used 20 training viewers and 40 later held-out viewers, with 40 eligible candidates and one prohibited high-scoring item per viewer. Synthetic judgments intentionally favor interest overlap over historical watch averages. The fraction marked relevant at 20 rose from **25% to 75% on that constructed example**. Both orders had 20 unique creators, 5% maximum share, zero prohibited or repeated rows and 20,021 bytes at p95 for the JSON item array. Ranking p95 was 1.38 ms for rules and 1.25 ms for the challenger in the paired suite. The final isolated replay measured 1.17 ms and 1.37 ms respectively. Both cleared the budget, with no consistent speed advantage. Timings exclude training, candidate retrieval, feature extraction and HTTP handling. The bytes guard uses supplied compact item sizes plus separators and brackets. Check the whole response separately for release.

Seven focused regression tests passed with no skips. Two replay tests also passed in isolation after tightening the boundary check. A lift of exactly 40 yes responses across 800 judged slots passed, and 39 failed. Reversing holdout judgments failed the relevance gate. A null result with concentrated creators and heavy items failed relevance, diversity and bytes. Missing judgments, unsafe or duplicate row definitions, split overlap, chronology errors and incompatible versions fail input checks. Eligibility comes from the reviewed input and requires a separate live audience check in the serving path.

**Keep rules v4 in production.** The local run contained no independent real-world judgments or randomized comparison. The [P1 playback events](p1-delivery-telemetry.md) do not provide those labels. This experiment verifies evaluation behavior only. No actual relevance lift, safe model deployment or low-memory device benefit has been established.

## Reproduction and rollback

Run from the backend checkout against a disposable local replica set. Use the active loopback port in the URI. The test creates a unique database and removes only that database. Omit the benchmark variable for the normal regression suite.

```powershell
$env:NODE_ENV = 'test'
$env:KRUVIQ_TEST_MONGO_URI = 'mongodb://127.0.0.1:47635/?replicaSet=rs0'
$env:KRUVIQ_RESERVE_BENCHMARK = '1'
node -r ts-node/register/transpile-only --test --test-concurrency=1 --test-timeout=100000 src/tests/ranking-reserve.test.ts src/tests/ranking-shadow.test.ts src/tests/ranking-p1.test.ts src/tests/discovery.test.ts
```

For a separately reviewed, de-identified local snapshot of at most 32 MiB, run `node -r ts-node/register/transpile-only scripts/evaluate-ranking-shadow.cjs path/to/reviewed.json`. The contract is [RankingReplay](../../src/modules/ranking/shadow.ts). Use `version` 4, `train` and `holdout` arrays with one window per viewer, positive integer pseudonyms and times, at least 20 later independent holdout viewers, both training classes and 20–150 eligible candidates within 150 total per window. Each eligible item needs its binary relevance judgment, creator, primary topic, media format, serialized item bytes and pre-exposure [RankingFeatures](../../src/modules/ranking/ranking.interface.ts). Exclude private text, tokens and real identifiers. Exit codes are 0 for a local pass, 2 for failed gates and 1 for rejected input. None changes serving.

`RANKING_PUBLIC_RESERVE` defaults to false. Enable only with `true` on a controlled backend cohort after measuring real short-page frequency. Track refill outcomes, audience violations, repeated posts, p95 latency and response bytes. Stop the trial if safety, diversity or latency regresses. To roll back, route traffic to the control, or set the flag false and restart enabled processes. A disabled or incompatible reserve returns the existing `resetRequired` response for its sessions. Ordinary sessions remain valid where still cached. No database or client migration is required.
