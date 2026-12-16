# P1.3, P1.6 and P1.7 backend measurements

Measured on 15 December 2026 with Node 22.23.4 and disposable databases on a loopback Mongo replica set. The measurements cover the named local fixtures. They do not estimate production latency, mobile RAM or capacity. No live accounts, traffic or production indexes were changed.

The initial focused backend run passed all 25 tests with no skips. TypeScript passed with --noEmit before the additive migration follow-up. Both targeted history tests passed after the change, including a simulated incomplete copy, rollback, duplicate legacy IDs, an empty migrated history, removal and clear. The four files covered ranking and cache behaviour, the data paths below, identity and visibility regressions, and reposts.

## Acceptance results

| Check | Before | After | Gate |
|---|---:|---:|---|
| 150 ranked candidates, 20 creators, 1,000 nonmatching follows, p50 | 176.74 ms | 6.19 ms | Same ordered IDs and scores |
| Same run, p95 | 241.42 ms | 26.27 ms | 89.1% lower, target at least 50% |
| Session A through F with C removed after page one | D E, then E F | D E, then F | No duplicate. Retry of the same cursor returns D E with unchanged eligibility |
| Missing, cross-viewer or wrong-feed session | Previously rebuilt page one on a cache miss | Empty terminal page with resetRequired | No silent restart |
| 1,000 unique writes of a 96-character payload, before expiry | 1,000 retained entries under the original unbounded map | 5 entries, 505 serialized bytes under a 512-byte test budget | All entries and namespaces reclaimed after advancing the clock and sweeping |
| Auth session lookup for 200 devices | 10,928 bytes | 182 bytes | Select only the matching device ID and activation state. Keep token version, account restrictions and capabilities |
| Default lean user lookup for a synthetic 1,000-watch account | 125,199 bytes with embedded array selected | 182 bytes | Below 5 KB and no embedded history |
| Safe HTTP profile user object with zero and 1,000 history rows | 327 bytes at zero | 335 bytes at 1,000 | Same keys, below 5 KB. The existing test also changes the bio |
| Fallback previews at 1 and 50 chats | 2 and 100 reads for the fallback alone | 5 and 5 reads for the full repository page including fallback | Constant reads, latest visible sender retained |
| Approved advertising at 1 and 20 campaigns with one group each | 6 and 63 reads | 6 and 6 reads | Constant reads. Inactive, unapproved, untargeted or unfunded rows stay out |
| Two common-term candidate windows over 10,000 mixed posts | 40,000 document examinations | 20,000 | 50% fewer, both top-20 windows and both final top-10 orders unchanged |

The original duplicate is the audit fixture from report 06. The cache baseline follows from one entry per unique key without eviction. The timing harness alternates the previous membership scan and the new lookup every iteration, includes set construction, freezes ranking time, runs ten warmups per arm and reports nearest-rank percentiles across 50 runs per arm. It checks exact equality for no follows, misses and hits before timing. Other local build activity can affect both arms. The profile test also measured a legacy whole-user serialization of 124,551 bytes. P0 had already allowlisted the HTTP profile fields.

The search figure counts Mongo executionStats.totalDocsExamined for the old pair of sorted text queries versus the new single sorted candidate aggregation. The aggregation sorts IDs, scores and tie-breakers once before partitioning the two windows. The follow-up fetch for the union of up to 40 candidates in this test, population, policy checks and other search entities are outside this metric. The first 50 matches are images, so simply filtering the first post window for videos would fail the comparison. Repository read counts use Mongoose debug hooks with the old loops and the new batches on the same fixture. Inbox counts exclude service-level unread and sharing policy checks.

A repeat from the clean checkout after the builds measured 90.18 → 3.34 ms at p50 and 184.20 → 7.21 ms at p95. Both ran 50 measured alternated iterations per arm. The repeat reduced p95 by 96.1% with parity assertions passing. [Raw results](p1-results.json)

## Delivery and cache rules

- The feed snapshot holds ordered IDs. Delivery checks current deletion, playback readiness, visibility, both block directions and viewer feedback before populating winning authors and sounds. Both author flags come from one batched relationship query per scan window. The additive booleans are post.user.isFollowing and post.user.isFollower.
- A page cursor counts examined slots and leaves the first eligible lookahead for the next page. It is scoped to viewer and feed. The process-local session lasts at least 180 seconds absent capacity eviction and has a 1,000-ID ceiling. On expiry, eviction or routing to another process the receiver gets items=[], hasMore=false, nextCursor=null and resetRequired=true. The client can keep its current list until refresh. Legacy seed/offset cursors remain readable. Debug and legacy offsets do not provide the session snapshot guarantee.
- The cache caps UTF-8 serialized key/value bytes at 16 MiB, entries at 4,096, keys at 1,024 bytes, namespace versions at 4,096 and tracked concurrent generators at 256. The sweeper runs every 15 seconds, expired entries also miss on read. Namespace versions are never reused after eviction. These limits do not claim to cap total JavaScript heap or cancel underlying I/O.
- Search rate limits stay in place. Changes to posts, follows and restrictions are rechecked on delivery. Session continuation does not fetch scoring context unless the discovery tail needs extending.

## Watch history and rollout

Apply the checked-in index catalog to an approved replica set before enabling the new writers. The required history indexes cover unique user/post pairs, chronological paging, unique user/event receipts and seven-day receipt expiry. Drain older writers before switching versions. New code reads the first 100 legacy rows for ranking until conversion. A first history read, write or item deletion copies embedded records in one Mongo transaction, issuing bulk upserts of at most 250 rows per batch. The newest per post retains its ID, timestamp and progress. Before committing the hidden watchHistoryMigrated marker, the transaction counts copied records for the distinct source post IDs. A mismatch rolls back the copy and marker. The original array remains intact and excluded from ordinary user reads. Ranking stops consulting the embedded array once migrated, including when the new collection has no remaining rows.

No automatic legacy cleanup runs. An explicit user deletion removes all copies for the corresponding post and clearing history removes both stores in a transaction. An older item ID for a duplicate entry still identifies the same post. The retained snapshot does not contain later writes. Reconcile later additions before any rollback and verify parity before any separately approved cleanup.

New playback clients send eventId and fractional watchedSeconds. The history row, seven-day deduplication receipt and post counters commit together. Retrying a recorded event after clearing history does not recreate a row. A legacy request without an event ID remains compatible and cannot be deduplicated reliably. Account erasure removes both collections. Clear-history removes visible records and keeps only the bounded retry receipts. If a rollback is needed after conversion, keep this history reader and writer running or perform a separately verified reverse migration before using a legacy-only reader.

## Reproduction

From the backend checkout, set NODE_ENV=test and KRUVIQ_TEST_MONGO_URI to an isolated loopback replica set matching mongodb://127.0.0.1:<port>/?replicaSet=rs0. The integration tests generate their own uniquely named databases. Without the URI the database tests skip. Run the benchmark separately for a cleaner timing comparison.

~~~powershell
node -r ts-node/register/transpile-only scripts/benchmark-ranking.cjs
node -r ts-node/register/transpile-only --test --test-concurrency=1 src/tests/ranking-p1.test.ts src/tests/data-p1.test.ts src/tests/identity.test.ts src/modules/posts/tests/repost.test.ts
~~~
