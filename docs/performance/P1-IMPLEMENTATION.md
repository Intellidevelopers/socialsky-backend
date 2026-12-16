# Kruviq P1 implementation and verification

The comparison point is the [P0 working tree](P0-IMPLEMENTATION.md). The tests use synthetic accounts, a disposable loopback replica set, actual FFmpeg and FFprobe binaries, a storage adapter and native mobile adapters. The timing and byte comparisons below identify the fixture that produced them. Live credentials, user data and production infrastructure were outside this run.

## Final verification on 15 December 2026

Both suites passed with **136 tests and zero failures, skips or cancellations**. See [machine-readable results](p1-results.json). The clean backend directory matched all 321 source files, scripts, manifests and build configuration files in the checkout byte for byte. A fresh offline npm ci installed 351 packages. The build passed and the backend suite passed 95 tests. Mobile passed 41 tests, typechecking and the Expo Android export. The 48 files totaled 14,659,781 bytes with no fixture bytes. Relative to P0, the total fell 6,708 bytes and the Hermes file grew 64,619 bytes.

An additional paired benchmark after build work finished measured 184.20 to 7.21 ms for ranking p95, a 96.1% reduction over 50 measured iterations in each arm. The first comparison under host contention is retained below. Four-account local HTTP p95 was 266 ms during the combined run and 118, 112 and 134 ms in three separate repeats. The third repeat missed the 80 ms median target at 89 ms. Across these four runs 480 successful reads and 16 injected 503s returned the expected status and identity checks passed. The device and production gates remain open.

To reproduce, use Node 22 with locked dependencies in a disposable checkout. Run the mobile commands in the companion report. In the backend set NODE_ENV to test, KRUVIQ_TEST_MONGO_URI to a disposable loopback replica set at mongodb://127.0.0.1:<port>/?replicaSet=rs0, and FFMPEG_PATH and FFPROBE_PATH to local binaries. The test runner compiles a separate output tree. Use a clean build directory since the package build replaces dist.

~~~powershell
npm ci --offline --no-audit --no-fund
npm run build
npm test
node -r ts-node/register/transpile-only scripts/benchmark-ranking.cjs
node --test --test-timeout=90000 dist/tests/operations.test.js
~~~

## Change record

| Area | Before | Verification and acceptance |
| --- | --- | --- |
| P1.1 startup | Four state publications during activated restoration, inbox request at launch | One publication. No inbox call before frame and idle. 120 simulated restores with no intermediate routing decision. Keep fixture hashes at zero and the complete Android export below 20 MB. |
| P1.2 playback | Audit jump over 12 unready sources requested 11 files | Zero unready downloads. Peak one playing and one claimed across 200 scripted changes. Current item only on every network. |
| P1.3 reads | Eight identical concurrent reads made eight calls. An old query replaced a fresh result. | One transport call. Latest query wins. Failed refresh retains all rows, retry clears the affected error and expired sessions offer explicit refresh. Hydrated creators require no per-row status requests. |
| P1.4 publishing | A lost video acknowledgement required a full-file retry. P0 already polled compact status. | No accepted part resent in three simulated outages. One post and job after storage acknowledgement loss. Zero full-thread polls. Unchanged status has no response body. |
| P1.5 delivery | Standard lowest rung 7,490,540 B/min in the generated nine-second fixture | Trial 2,357,860 B/min with a 40.1% encode CPU increase in the paired run. All outputs decoded. Standard stays enabled. [Delivery measurements](p1-delivery-telemetry.md) |
| P1.6 ranking | 1,000 follows, 150 candidates, p95 241.42 ms with repeated membership scans | 26.27 ms, 89.1% lower with identical ordering and scores, above the 50% reduction target. No repeat across changed eligibility. [Ranking evidence](P1-RANKING-DATA.md) |
| P1.7 data access | 100 fallback reads for 50 conversations, 63 reads for 20 campaigns, 40,000 search candidate documents examined | Five repository reads for the inbox page, six for ads, 20,000 examined with unchanged top results. Public profile stays below 5 KB. [Data and history checks](P1-RANKING-DATA.md) |
| P1.8 telemetry | Two stalls counted as six. Visibility could count a frozen frame. | Exactly two stalls after nine duplicate deliveries. 3,250 ms expected and measured. Zero frozen or background watch credit. [Retention and trace](p1-delivery-telemetry.md) |
| P1.9 operations | Twenty overlapping scrapes issued 40 MongoDB commands and had no remote worker samples | Two commands, four numeric worker samples and one retained dead job. Four injected failures produced four expected 503 responses. [Load results and limitations](P1-OPERATIONS.md) |
| P1.10 navigation | Dead post and hashtag destinations. Push taps could be lost during login. | Thirty duplicate pairs generated 30 actions. One authorized story mention sent, none after loss of eligibility. Both members of a chat can fetch its peer, four denial cases return 404. |

The mobile checkout contains `docs/mobile-p1.md`, `docs/p1-launch-navigation.md` and `docs/p1-playback.md` with the corresponding tests and device checklist.

## API additions under /api/v1

All post operations below require an authenticated session. Existing form uploads and single-object signed uploads remain available. Mobile uses multipart only for single-video drafts above 5 MiB with an explicitly configured storage origin. Sessions are scoped to the account and a draft UUID. Unsubmitted sessions expire after 24 hours. A grant lasts five minutes.

| Operation | Contract |
| --- | --- |
| `POST /posts/uploads/multipart/:key` | Send `fileName`, `contentType` and integer byte `size` up to 100 MiB. Read `generation`, `partSize`, 1-based `acknowledged` parts, `assembled` and `expiresAt`. After publication a repeat returns `postId`. |
| `POST /posts/uploads/multipart/:key/part` | Send `generation`, `number` and lowercase hex MD5 `checksum`. The response contains `grant`, `contentMD5` and `expiresIn`. PUT exactly the planned part bytes to the signed destination with the returned Content-MD5, without an API token. |
| `POST /posts/uploads/multipart/:key/complete` | Send the generation and normal video post fields. The API uses its stored object, content type and filename. It checks part sizes and checksums, assembles the ordered list, verifies object metadata and file signature, and copies the checked version to the worker source. Returns the queued post. After an ambiguous failure resume via the first route. |
| `DELETE /posts/uploads/multipart/:key` | Persists cancellation even when storage initiation has not finished. Cancels an unpublished post if the transaction already won. A ready post is left intact and returns `cancelled=false`. |
| `GET /posts/:id/status?version=…` | Owner-only status now supplies a version. Matching versions return 204. With no version the normal compact response is unchanged apart from the extra field. |
| `DELETE /posts/:id/upload` | The original `cancelled` flag reports a new transition only. `alreadyCancelled` distinguishes a repeated owner request from an ineligible request. |
| `GET /posts/:id?commentLimit=20&before=…` | Limit 0 returns only the post and counts. A positive limit up to 30 slices comment slots before author population. Pass the returned `nextCommentCursor` to continue. Omitting the limit keeps the legacy tree for existing clients. |
| `GET /posts/:id/comments/:cId/replies?before=…` | Up to ten reply slots at a time. Use `nextReplyCursor`. Both routes recheck visibility. Deleted or ineligible authors can make a page shorter than the requested limit. |
| Ranked post feeds | The populated author includes `isFollowing` and `isFollower`. A missing session returns an empty terminal page with `resetRequired=true`. Keep stale content and offer refresh. |
| `GET /chat/:chatId/peer` | Resolve a push destination for an eligible participant without creating a new chat or marking messages read. |

## Recovery and query checks

- The 100 MiB virtual file lost a PUT response after parts 2, 10 and 19 in separate runs. Resuming after module restart sent 90, 50 and 5 MiB respectively, compared with a 100 MiB resend by the previous form retry. Each run accepted exactly 20 parts and completed once. A rejected grant required one new signature. A wrong origin sent zero bytes.
- Storage acknowledgements come from ListParts. Source size, part order and part checksums are verified before completion. MD5 is used for accidental corruption detection. Authorization is by owner, session generation and signed grant. An unexpected checksum or length prevents completion. Native transfers stage one 5 MiB part in 256 KiB blocks.
- The staging object uses a random private `incoming/` key, outside the legacy completion namespace. Losing the storage completion response can be recovered via HEAD. The session claim commits with the post and durable job. A concurrent cancellation invalidates that claim. If the client loses a cancellation response its saved intent prevents automatic publication. Tests cover the cancellation race, expiry, foreign owners, refusal when disabled and an account erasure with another owner's session retained.
- On a post with 1,000 comments and 26 replies on its newest comment, the legacy JSON measured 296,701 bytes, the first page 9,261 bytes and the summary 1,245 bytes. A prepended comment did not shift page two. Replies were returned in groups of 10, 10 and 6. These changes bound serialization and population. Comments remain embedded, so MongoDB still reads the post and counts active rows. Physical removal during erasure can shorten a traversal.
- The storage tests use an actual offline SDK signature and simulated provider responses. The [R2 multipart guidance](https://developers.cloudflare.com/r2/objects/multipart-objects/) and [S3 compatibility table](https://developers.cloudflare.com/r2/api/s3/api/) inform part sizing and Content-MD5. A live storage smoke test is required before enablement.

## Rollout and rollback

1. Use a verified backup and an approved replica set. With explicit `P0_DB_URI` and `P0_DB_NAME`, run `npm run indexes:p0` after building to inspect the shared additive catalog. Review missing indexes, conflicts, duplicate keys, storage and topology. Apply reviewed additions with `npm run indexes:p0 -- --apply` and repeat the inspection. The test creates and reapplies the catalog on an empty disposable database. The production catalog was not changed.
2. Deploy the API and workers together before mobile. Drain legacy history writers before conversion. New history copies are transactional and retain the original embedded data until user removal or clear. Check count parity before switching readers. Keep the new reader on rollback so writes after conversion remain visible. See [migration notes](P1-RANKING-DATA.md). New diagnostics expire after 14 days, watch retry receipts after seven days. Legacy telemetry lacks the new expiry field and remains untouched.
3. Storage owner should deny public origin access to staging and source objects. Configure expiry of abandoned multipart uploads and temporary `incoming/` objects after the 24-hour recovery window. Reconcile orphaned promoted sources, including a cancellation after copying. Verify actual PUT headers, MD5 part ETags, conditional copy, playback, account erasure, storage cleanup and lost responses on staging. Only then enable `ENABLE_RESUMABLE_UPLOADS=true` and set the matching per-build HTTPS storage origin. To roll back, stop assigning new drafts to multipart, retain the old upload origin and drain in-progress sessions. The backend flag gates new sessions only.
4. Keep `HLS_DELIVERY_PROFILE=standard` and `HLS_PUBLIC_EDGE_CACHE=false` until the media owner can compare real stalls, first frames, CPU and bytes, and verify edge authorization and revocation. Stop the trial on quality or latency regression. Review upload and media flags at the end of the first staged cohort before widening rollout.
5. Verify signed Android and iOS routing, OS push delivery and deep-link association. Run the preview device matrix and repeat mixed traffic under controlled load. Variable local latency, including runs above the p50 and p95 thresholds, prevents a production performance claim. No app release, remote index change, service deployment, live push or live storage action occurred.
