# Kruviq P2 implementation and verification

## Scope and evidence

P2.1 through P2.4 are implemented in the two working copies. The [P1 results](P1-IMPLEMENTATION.md) are the comparison point. The Git heads were `e594200` for the API and `ce6d885` for mobile. Both already had uncommitted work, so checking out those commits alone would not reproduce P1. [Machine-readable measurements](p2-results.json) distinguish controlled results from release checks.

On Windows with Node 22.23.4 and MongoDB 8.2.6, a clean offline install added 351 backend packages. All 336 backend source, test, script, manifest and build configuration files matched the checkout byte for byte. The isolated build passed. The complete API suite passed **127 tests**, up from 95 at P1. Mobile passed **78 tests**, up from 41, plus TypeScript and the Android Hermes export. No tests failed, skipped or were cancelled in the final runs. The first combined API run caught a rate-limiter compatibility regression. The fix preserves ordinary atomic updates and now passes both simultaneous first-use and expired-window tests. Mobile typechecking also caught a nullable chat ID, now handled before fetching messages or marking them read.

## Acceptance results

| Area | Controlled baseline | Verified behavior |
| --- | --- | --- |
| [P2.1 Discover relevant creators](P2-DISCOVERY.md) | 5 distinct matching creators in 20 Home results, 27,436 bytes | 12 in 16 Explore tiles. No duplicates or prohibited rows. Combined compact Home and Explore metadata totaled 26,931 bytes. No hidden Explore request on launch |
| [P2.2 Drafts and edits](P2-CREATOR-TOOLS.md) | No editable library. The three-second video ignored a 1.75 s selection and showed a red cover | Cold reload recovered the last saved revision. HLS and preview start on blue. Published duration is 1.75 s. Three selected posters are green. The mixed tone ratio and private audience passed |
| [P2.2 Sound rights](P2-SOUND-WORKER.md) | Five changed or unauthorized sounds still encoded and published | Zero encodes on those five. Revocation during encoding also prevented publication. [Sound details](P2-SOUND-DETAILS.md) uses explicit playback and fetches 12 clips at a time |
| P2.2 Recovery | No manual server retry or owner history | Two simultaneous retries produced one additional job. One of one synthetic failed videos recovered. The owner retained the original post ID and no peer read succeeded |
| [P2.3 Message requests](P2-REQUESTS.md) | Two stranger sends created two messages and four socket events | Both blocked before acceptance, with zero regular Inbox rows, messages or events. Two simultaneous accepts produced one message. The 10/hour limit rejected exactly one of eleven concurrent attempts |
| P2.3 Saved posts | Account plus Bookmarks requested two pages of 50, both the first page | One on-demand request for 18. A deleted cursor post and newly blocked author left 3/3 eligible rows on the next server page. The fixture traversed 31 unique eligible results |
| [P2.3 Notifications](P2-NOTIFICATIONS.md) | 15 push jobs, 11 activity rows, 11 socket events and one already queued provider call despite opt-out | Zero in each disabled case. An allowed follow still produced one call. Prior provider handoffs cannot be recalled |
| [P2.4 Creator insights](P2-CREATOR-INSIGHTS.md) | HTTP 404, watch filter examined 1,019 index keys | HTTP 200, 329 bytes, 20 keys. Own totals reconciled to 2 posts, 30 views, 3 likes and 2 comments. The audience was withheld at 9 and visible at 10 |

These are separate tests with synthetic records and local adapters. Counts of returned creators, encoded durations, bytes and scanned keys are measured. They do not establish user engagement, handset frame times, production throughput or real provider behavior. The API exercises HTTP, Socket.IO, transactions, real FFmpeg/FFprobe fixtures and controlled storage and notification providers. The P1 delivery profile and public-edge-cache defaults were retained.

## Release size and response times

The Android export contains 48 files, 14,757,214 bytes total and 8,886,355 Hermes bytes. This adds 97,433 bytes overall (+0.66%) compared with P1. There are zero packaged video fixture bytes. No new mobile or backend dependency was required.

The [P1 HTTP exercise](P1-OPERATIONS.md) ran once during the combined build and three times sequentially afterward. Each run had 120 successful authenticated reads across four accounts, four expected dependency failures with HTTP 503 and zero wrong-account responses or unexpected failures. Run `node --test dist/tests/operations.test.js` from the compiled backend with the same test environment to repeat.

| Run | P1 p50 / p95 / p99 ms | P2 p50 / p95 / p99 ms |
| --- | --- | --- |
| Combined | 75 / 266 / 339 | 114 / 234 / 309 |
| Separate 1 | 74 / 118 / 185 | 93 / 129 / 198 |
| Separate 2 | 78 / 112 / 182 | 96 / 150 / 255 |
| Separate 3 | 89 / 134 / 152 | 65 / 113 / 167 |

The provisional p50 / p95 / p99 thresholds are 80 / 200 / 500 ms. P2 exceeded the first two during the combined run. The three separate p95 and p99 results passed, while two of three medians exceeded the threshold. Latency remains an open release gate. The four runs do not isolate a causal effect or qualify production capacity.

## Deployment and rollback

1. Inspect the target with `npm run indexes:p0` from the compiled API and explicit `P0_DB_URI` and `P0_DB_NAME`. Review topology, conflicts, duplicate pairs, build duration and capacity. The additive catalog includes pair uniqueness and request listing, rate-limit uniqueness and TTL, saved and sound paging, owner history and post-first watch history. On an approved target, `npm run indexes:p0 -- --apply` adds missing indexes. Recheck before serving traffic. The test replica verified repeat application. No shared database was changed.
2. Drain old chat, socket, push and media workers. Deploy compatible workers and API before mobile. A legacy encoder can ignore an edit, and a legacy sender can skip consent or delivery checks. Keep the enforcement and edit-aware workers in place during a client rollback. Never pass edited uploads to an older encoder. Existing unedited jobs and older global feed responses are covered.
3. Verify the approved soundtrack catalog and storage access in staging. Validate Android preview timing, selected cover and playback on a second account. The original source still crosses the network. Repeat cold launch, session bytes, hides, retry rates and scroll measurements on the P1 device matrix. Compare against equivalent P1 sessions before expanding. Stop expansion on a privacy violation, a broken edit, unexpected duplication or worse device results.
4. Keep monitoring input and storage failures separately from worker failures. The Studio completion and recovery fractions cover visible rows only. Confirm real push tokens and platform notification delivery on test accounts. The thresholds and reach query need representative load and privacy review before expansion.

## P2.5 commerce

The roadmap requires business, provider, store and legal sign-off before settlement work and independent clearance before payouts. No such sign-off was supplied. Settlement, ledger integration and real transfers remain out of scope for this build. The existing containment test checks ten disabled HTTP paths, no LIVE socket events, zero provider payments, zero wallet transactions and unchanged zero balance. The mobile release graph excludes spending and LIVE destinations. Sandbox duplicate delivery, reordering, refunds, insufficient funds, concurrency and pilot reconciliation remain pending that approval.

## Reproduction

From a separate backend build directory, install the locked dependencies and run `npm run build` and `npm test`. Set `NODE_ENV=test` and `KRUVIQ_TEST_MONGO_URI` to a disposable local replica such as `mongodb://127.0.0.1:47634/?replicaSet=rs0`. Supply local `FFMPEG_PATH` and `FFPROBE_PATH`. The tests use random isolated databases. Run `npm test`, `npm run typecheck` and `npm run export:android` in mobile with `KRUVIQ_ENV=test` and `EXPO_NO_DOTENV=1`. See mobile `docs/mobile-p2.md` for artifact deltas and remaining device checks.
