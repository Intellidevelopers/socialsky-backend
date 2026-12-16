# Interaction settings

## Contract

The previous menu had no dedicated screens for the eight interaction controls. Each now opens a real editor in the mobile module `screens/Settings/InteractionSettings.tsx`. The menu shows confirmed account values only. One read supplies the four summaries. In-flight reads are shared only within the same session. The UI waits for the server to echo the chosen value, prevents concurrent saves and offers a fresh read on failure. It does not use successful HTTP status alone as proof that an older server applied a change.

All endpoints below are under `/api/v1` and require an activated account. `GET /settings/privacy` returns `data.settings`. `PATCH /settings/privacy` accepts one or more fields from the allowlist below or the existing `privateAccount`, `readReceipts` and `profileDiscovery` booleans. It rejects empty, unknown and incorrectly typed input and updates only submitted fields. These new fields use additive defaults for legacy accounts. No existing document needs to be replaced.

Audience values are `everyone`, `followers` and `nobody`. Followers must follow the account being protected. A setting never overrides an existing block, account restriction or post visibility check.

| Control | Field | Default | Result |
| --- | --- | --- | --- |
| Comments | `comments` | everyone | Protects new comments and replies. Closing comments on an individual post takes priority. The author can still respond on an open post. Existing comments are retained. |
| Mentions | `mentions` | everyone | Limits autocomplete, structured tags and separate mention alerts for posts, reels, stories, comments and replies. Plain text and ordinary reply notifications are unaffected. |
| Direct messages | `messageRequests` | everyone | Limits new requests, including direct HTTP requests outside the client. People the recipient follows can message directly. Existing conversations and prior requests remain accessible. |
| Reuse of content | `reuse` | true | Disabling prevents new reposts. Previous reposts, undo and links remain available. |
| Downloads | `downloads` | true | Controls in-app copies of public media. A private account or restricted post cannot grant other people a download. The owner can still save available media. |
| Following list | `followingList` | everyone | Controls the following list, independently of counts and the followers list. |
| Liked videos | `likedVideos` | nobody | Visitors cannot see the collection by default. An authorized visitor gets only available public videos. The private owner favorites and bookmarks endpoints are unchanged. |
| Viewers | `profileViews` | true | Both participants must opt in for new profile visits and viewer list participation. Old visits can reappear when both opt back in. Delivered notifications are retained. The notification preference for profile alerts is a separate switch. |

The profile responses include `canViewFollowing` and `canViewLikedVideos`, without exposing the underlying choices. `GET /posts/liked/:ownerId?limit=24&cursor=...` checks access afresh on every page. The maximum page size is 50. The mobile profile fetches liked videos only after the visitor selects that tab. Filtering unavailable videos can leave short pages. The next cursor remains usable.

## Media delivery

`GET /posts/:id/download` checks the current audience, readiness and download policy. It returns `postId`, `authorId`, `mediaType` and a `files` array with `url` and `type` under `data`. Metadata is private and not cached. The media library action and offline videos both obtain this authorization. External sharing falls back to a link if a file is unavailable.

The endpoint chooses the lowest-bandwidth published HLS rendition or an already published progressive MP4. Equal bitrates favor the smaller named rendition on mobile and in download grants. The standard delivery fixture advertised both source and 480p at 2,660,000 bps. The source used 1,536,899 media bytes versus 1,123,581 for 480p, saving 413,318 bytes (26.9%) in this fixture. The mobile regression test initially chose source and now chooses 480p regardless of order. Both selectors retain the lower bitrate when rates differ. It never falls back to the pre-edit source, which might contain private frames or original audio. Mobile accepts only the app's ordered, completed fMP4 variant layout. It writes the initialization fragment followed by each numbered media fragment without loading the full video in memory. The default transfer ceiling is 100 MiB, with lower limits available to the offline store. Cancellation, invalid playlists, size overruns and failed requests remove incomplete files. Other HLS layouts cannot be saved with this implementation.

A disabled creator setting returns `DOWNLOAD_DISABLED`. An eligible viewer of a restricted post or private account can receive `DOWNLOAD_AUDIENCE`. Other errors do not imply that the creator disabled saving. For older video records without variant metadata the app can resolve one level of Kruviq's master playlist, choosing the lowest bandwidth among recognized same-directory renditions.

The reuse switch also controls new uses of original sounds from public videos. Permission is checked at selection, submission and again by the video worker. Removing the source or restricting its audience prevents new third-party use.

The download switch governs new in-app copies. Existing copies, captured screens, third-party access to already delivered playback assets and older clients with direct asset URLs remain outside its control. This feature does not revoke media previously delivered to another device.

## Rollout

Build the backend and run `npm run indexes:p0` with explicit target variables `P0_DB_URI` and `P0_DB_NAME`. Review the missing and conflicting indexes with the database owner. The catalog adds `{ likes: 1, isDeleted: 1, _id: -1 }` on posts for cursor reads. On the intended replica set, the existing additive installer uses `npm run indexes:p0 -- --apply`. Check the catalog again before rollout. No production index was installed during development.

Deploy all API nodes enforcing these controls before the matching mobile build. An old API could ignore the new preferences on other people's writes. Any rollback must retain server-side enforcement. Disable affected actions rather than widening access if enforcement fails.

## Automated checks

A disposable loopback MongoDB replica, four synthetic accounts and signed requests produced 62 checked HTTP responses across 7 passing backend tests. The privacy read ran one token revocation check. Cases include invalid input, cross-account isolation, concurrent patches, private accounts, opt-out, friendship direction, revoked access, filtered favorites, retained chat consent, hidden mention identifiers and undo after disabling reposts. The posts index was verified in the fixture.

Five mobile tests exercised the eight editors, single-key saves, error recovery, download grant identity and partial-file cleanup. A separate FFmpeg check generated a 5-second clip and three HLS segments. A 359,835-byte assembled MP4 decoded 120 H.264 and 236 AAC frames. The SHA-256 of decoded audio and video matched playback of the generated playlist. This test used controlled filesystem and fetch adapters. Native gallery permissions, device termination, carrier handoff and CDN behavior still need physical device checks.

Run from the backend root, substituting a disposable local replica port and the appropriate tool paths.

```powershell
$env:NODE_ENV = 'test'
$env:KRUVIQ_TEST_MONGO_URI = 'mongodb://127.0.0.1:47637/?replicaSet=rs0'
node -r ts-node/register/transpile-only --test --test-timeout=120000 src/tests/interaction-settings.test.ts
Set-Location ../socialsky
node --test scripts/tests/interaction-settings.test.cjs
# Set FFMPEG_PATH and FFPROBE_PATH if the tools are outside PATH.
node --test scripts/tests/published-video.cjs
```
