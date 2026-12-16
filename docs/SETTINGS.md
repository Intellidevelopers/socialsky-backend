# Settings API and rollout

The mobile menu has 41 actions. Authenticated server preferences use the existing session and response envelope. Device-only actions such as display, cache cleanup and offline file management stay on the device. The server controls authorization to download a file. No new worker or runtime dependency is required.

## Account settings

The router in `src/modules/account-settings` is mounted at `/api/v1/settings/account`. The owner comes from the authenticated session on every request. Responses use `Cache-Control: private, no-store`. Success payloads appear in `data`.

| Method and path relative to the mount | Contract and acceptance |
| --- | --- |
| GET / | Return the owner's profile summary, email verification, creation date, photo, location label and listing status. Omit devices, tokens, contacts and history. |
| GET /audience | Return `audience`. A missing field keeps the legacy default of `public`. An unrecognized stored value falls back to `private`. |
| PATCH /audience | Accept only `audience` with `public`, `friends` (followers) or `private`. Return the persisted choice. An explicit post choice takes precedence. An omitted choice on create uses this setting. |
| PATCH /location | Require country and state, accept an optional city, trim each to 1–100 characters and reject other fields. Saving explicitly lists the named place on the profile. The server omits both raw location and display label from visitor responses until opt-in. |
| DELETE /location | Clear the location and the listing flag. Other profiles remain unchanged. |
| GET /posts | Owner's undeleted posts, 140 characters of text at most, audience, comment permission, media type, processing status and date. No assets or feed hydration. Existing `PATCH /api/v1/posts/:id` and `DELETE /api/v1/posts/:id` enforce ownership. |
| GET /balance | Wallet totals plus a page of transactions for this user. Preserve the existing units. No wallet creation, transfers or simulated credits. |
| GET /ads | Advertiser status plus a page of campaigns for that advertiser. No simulated campaigns, billing or ad placement. |

Each list returns `items` and `nextCursor`. Request the next page using `?cursor=<nextCursor>`. A null cursor ends the list. The query validates the 24-hex cursor, scans up to 21 matching rows in descending ID order and returns at most 20. Wallet or advertiser details are null when absent.

## Other modules

- [Interaction settings](INTERACTION-SETTINGS.md) covers the eight privacy choices, the reads and writes they constrain, and published media grants. Read receipts continue to use `/api/v1/settings/privacy`. Language uses the existing Explore content preferences.
- `/api/v1/settings/media` persists independently validated playback, music, captions, contrast, text and data-saving choices. Existing mute and captions controls share their backing fields.
- `/api/v1/settings/family` owns time reminders, invite preview, pairing by mutual consent, disconnect and LIVE preferences. A shared reminder gives neither participant access to the other's activity. LIVE viewing rules apply to the isolated pilot. Notification creation and delivery check the current choices.

### Request cost and regression criteria

Previously the five legacy routers mounted authentication across the common settings prefix. From the original registration order, a request for privacy, devices, watch history, content preferences or notification settings traversed 1, 2, 3, 4 or 5 authentication handlers respectively. Scoping authentication to matching routes preserves checks and avoids 10 duplicate passes across those five reads. The mounted API test counts one token revocation lookup per request across all five plus account, media and family. The baseline is a code-path count, not a latency measurement.

The fixture with 41 eligible posts, a deleted post and another owner's post must return 20, 20 and 1 unique results. The first page of data measured 4,591 UTF-8 bytes. Raw credentials and upload metadata must be absent. The suite also checks malformed requests, expired or revoked access, absence of billing records, owner boundaries and post creation with omitted and explicit audiences.

### Measured page costs

The standalone paging test inserts 3,000 records per collection with one match every 25 records, or 120 for each owner. The baseline has the standard ID index on each collection and the existing wallet user index. The test applies the actual additive catalog on an isolated replica, repeats the same first-page reads and compares returned IDs and order. These counts come from MongoDB execution statistics. They do not predict production latency.

| Page query, including the lookahead row | Documents examined before | After | Change |
| --- | ---: | ---: | ---: |
| Wallet transactions | 120 | 21 | −82.5% |
| Advertiser campaigns | 525 | 21 | −96% |
| Liked public videos | 625 | 25 | −96% |

### Local results

All 310 automated checks passed. The 158 backend checks include 68 HTTP responses in the owner and access tests and 62 responses covering interaction enforcement. The 146 mobile checks include four additional screen action tests. Four cross-repository checks covered 45 settings requests from two accounts, interrupted upload, realtime recovery and a pilot with simulated media. The remaining two checks verified decoded offline audio and video, and database query plans. Both TypeScript checks and the Android test export passed. Nothing was deployed.

Earlier overlapping API and export runs encountered HTTP timeouts. Repeated isolated API runs passed under the existing timeouts. A publishing unit test also needed its mock to supply the new account audience dependency. The integration tests read the real stored preference.

## Release sequence

1. Use a transaction-capable MongoDB deployment. New preference fields are optional. Existing accounts require no backfill. Older saved locations remain private on the visitor profile until listed.
2. Build the API and set `P0_DB_URI` and `P0_DB_NAME` for the intended database. Run `npm run indexes:p0` to review the catalog and any conflicts. Added keys are `posts { likes: 1, isDeleted: 1, _id: -1 }`, `wallettransactions { user: 1, _id: -1 }` and `adcampaigns { advertiserId: 1, _id: -1 }`. The existing additive installer is `npm run indexes:p0 -- --apply`. Recheck after installation. No remote indexes were applied here.
3. Roll out server enforcement across API and worker instances before the matching client. Keep enforcement active during mobile rollback. Test a previous client against the new API. An earlier server may ignore new fields.
4. Run the mobile checks in the companion repository's `docs/settings.md`. Supply approved official document links before public distribution. Keep payments, ad delivery and public LIVE outside this rollout.

## Reproduction

Use Node 22, FFmpeg and FFprobe with a dedicated, disposable local MongoDB replica named `rs0`. Set `FFMPEG_PATH` and `FFPROBE_PATH` when the binaries are outside PATH. Adjust the sample port for the test replica.

```powershell
$env:NODE_ENV = 'test'
$env:KRUVIQ_TEST_MONGO_URI = 'mongodb://127.0.0.1:47637/?replicaSet=rs0'
npm test
node -r ts-node/register/transpile-only --test scripts/verify-settings-pages.cjs
node -r ts-node/register/transpile-only --test --test-concurrency=1 --test-timeout=120000 ../socialsky/scripts/tests/settings-http.cjs
```

The full suite compiles into a temporary directory. Run CPU-heavy bundle exports separately to avoid starving local HTTP tests. See the [measured results](settings-results.json) for suite counts and export sizes.
