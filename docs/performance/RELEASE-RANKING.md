# Home feed release checks

The [P3 ranking contract](P3-RANKING.md) still applies. The API serves rules v4. The public reserve defaults to off and the learned model runs only in an offline evaluation. This change reduces repeated work on existing routes and makes the case for any later reserve trial measurable.

## HTTP and database evidence

A pre-change run of the new HTTP test showed that the shared ranking router verified a request again when mounted under the authenticated posts router. The nested endpoint ran two token checks and 15 database reads for the same three rows that the two direct aliases served with one check and 13 reads. The fix mounts that router with its own authentication first. Every other posts route keeps the posts guard.

| GET path under /api/v1 | Session checks before → after | Mongo reads before → after | Body bytes before → after |
| --- | ---: | ---: | ---: |
| /posts/ranking/for-you | 2 → 1 | 15 → 13 | 3,171 → 3,171 |
| /ranking/for-you | 1 → 1 | 13 → 13 | 3,171 → 3,171 |
| /videos/ranking/for-you | 1 → 1 | 13 → 13 | 3,171 → 3,171 |

The test used a signed synthetic identity and a disposable MongoDB replica. It counted calls to the real token-revocation check and Mongoose find, findOne and aggregate operations. After a session version increment, all three ranking URLs, /posts and /posts/global/recommended returned 401. Authentication still runs on each request. No user or authorization result is cached.

The posts endpoints now share one response formatter. Older callers receive exactly the original shape. The explicit `compact=1` query already used on /posts/global/:type is now available on /posts, /posts/following and /posts/friends. It removes only `currentVideo` and `preloadVideos`, which duplicate the leading entries in `posts`. Callers can derive them from the list. Use the default if those fields are required.

| Path and published fixture rows | Legacy bytes | Compact bytes | Saved | Reads in either mode |
| --- | ---: | ---: | ---: | ---: |
| /posts, 3 | 6,348 | 3,267 | 48.5% | 13 |
| /posts, 20 | 23,690 | 20,609 | 13.0% | 13 |
| /posts/following, 20 | 23,654 | 20,579 | 13.0% | 12 |
| /posts/friends, 20 | 23,652 | 20,577 | 13.0% | 13 |

Each pair used the same fixture, including a mutual follow for the two relationship feeds. The test checks exact equality of all retained fields and requires at most 35,000 compact bytes for the 20-row fixtures. Bytes cover the serialized UTF-8 HTTP JSON envelope before network compression, excluding headers and media. These are local response sizes and read counts. Neither predicts handset latency or carrier usage.

## Measuring short pages without enabling the reserve

The existing protected `/health/metrics` snapshot has a `home` section. The same aggregates are on protected `/metrics`. Service counters cover successful authenticated first pages of For You across the posts, global and ranking routes. They exclude cursor continuations, resets, anonymous requests and explicit ranking debug output. Following and Friends use separate rankings and are excluded. Counts represent page calls, including repeat refreshes. They cannot establish unique users or impressions.

- `socialsky_home_total{event="pages"}` counts first pages. Divide window increases of `short` and `empty` by the increase of `pages` to measure incidence before any refill. `eligible` also requires that the normal candidate list is exhausted.
- `attempted` counts eligible calls that used the opt-in path. `failed` counts exceptions, `filled` counts pages brought up to the requested limit and `added` counts individual posts gained. `stillShort` and `stillEmpty` record the returned page. A zero denominator means there is no estimate.
- `socialsky_home_duration_ms` provides p95 for `scoring`, `service` and `refill`. Scoring covers feature extraction, ordering and diversity after candidate retrieval. Service includes context, retrieval, live permissions, hydration, optional refill and cursor creation. Refill measures only the extra work. Monitor the existing route latencies for HTTP duration including auth.
- `socialsky_home_body_bytes` reports p95 by `compact`, `legacy` or `ranking`. A single finish listener reads the existing Content-Length on successful first-page GETs. It skips debug requests, failed responses and absent lengths. No second serialization, response copy, analytics write or extra network call is needed.

Each p95 uses up to 512 recent numbers per series per process. Six circular windows retain at most 3,072 numbers. Sorting occurs at scrape time. The corresponding `_samples_total` counters report lifetime counts and no Prometheus p95 is emitted before the first sample. These metrics use fixed labels. The test checks the output for account IDs, bearer token, text and media host. Scrapes contain no new user-level record. Counter resets indicate process restart. Sum counter increases across processes. Review p95 per process with similar request sizes, without averaging percentiles or mixing control and reserve deployments.

## Acceptance and rollout

The focused run on 16 December 2026 passed **3/3** tests. In the mixed five-page scenario, three pages were initially empty and eligible. Two reserve attempts recovered 40 posts and filled both pages. One disabled control remained empty. Subsequent failures in pool creation and hydration incremented the failure count twice. The test also verifies rollback, revocation, pinned posts and normal page parity. The rolling window discarded all 512 old slow samples after 512 new samples.

The five synthetic service calls, including cold startup, measured 13.68 ms scoring p95 and 265.83 ms service p95. The two refills measured 79.08 ms p95. For five observations p95 is the maximum. The service reading exceeds the provisional 200 ms goal and is insufficient for a release decision. No production short-page rate, randomized relevance benefit, representative device data or traffic capacity has been measured.

Keep `RANKING_PUBLIC_RESERVE=false` until the control shows material short-page frequency in production and the 100 ms scoring and 200 ms service p95 budgets hold on representative traffic. Monitor identical page-size mixes, response bytes, blocked or hidden content, duplicates, diversity and user feedback as described in the P3 contract. Stop on an audience violation, lost winner, duplicate or budget regression. Route to control and disable the flag on trial nodes. Existing reserve continuations then require refresh. Remove `compact=1` to restore the legacy aliases on mobile independently of any server experiment.

Run from the API root with a disposable loopback replica set named `rs0`. Adjust the local port as needed.

```powershell
$env:NODE_ENV = 'test'
$env:KRUVIQ_TEST_MONGO_URI = 'mongodb://127.0.0.1:47636/?replicaSet=rs0'
node -r ts-node/register/transpile-only --test --test-timeout=100000 --test-concurrency=1 src/tests/ranking-release.test.ts src/tests/ranking-reserve.test.ts
```
