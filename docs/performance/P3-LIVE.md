# P3.3 · Closed LIVE pilot

## Decision

The public API still excludes LIVE. The pilot runs only when a development or test harness explicitly constructs `createLivePilot` with one approved host, a set of 1–25 approved viewers and a configured `LiveKitService`. The factory rejects production mode, invalid account lists and missing host uniqueness. No account is enrolled by default. Existing production containment, wallet and gift restrictions remain in effect.

The room service now sends authenticated HTTPS control requests. Local verification substitutes a provider at the HTTP boundary. The app and API tests did not connect to a real media server. Demonstrated demand, staff coverage, platform approval, physical-device quality, provider behavior and a sustainable operating budget remain open.

## Before and after

The first four comparisons used the same direct service probe before and after the changes, with local synthetic signing material and no provider calls. The remaining rows compare the dormant implementation inspected in P2 with API fixture results. No public broadcast was used as a control.

| Criterion | P2 behavior | P3 local result |
| --- | --- | --- |
| Room creation without credentials | Reported stub success | Failed with a service error, zero network calls |
| Host room administration grant | Enabled | Disabled. Camera and microphone publication only |
| Direct data publication | Enabled for host and viewer | Disabled for both. Viewer media publication is also disabled |
| Default join ticket lifetime | 3,600 s | 90 s |
| Count real connections | The old join method changed a process-local viewer set while issuing a ticket | Three viewer tickets yielded zero views before connection. Two participants then connected. Reconnect kept the distinct total at two. A signed short visit between polls raised it to three, including duplicate event delivery |
| Enforce moderation | Legacy code relied on local state and notifications to the client | Two comments persisted before the ban. Mute blocked a new write, unmute restored it, and a ban hid earlier comments. A failed eviction immediately denied API access on both nodes. Retrying removed the participant |
| Finish a room | The legacy final analytics path could use the last viewer count as the unique count | Repeated end requests returned one durable record with 3 distinct, 2 observed peak, 0 current and 2 accepted comments, with the end duration retained |
| Handle host loss | No tested server-side grace period | Reconnection cleared the absence marker. A subsequent poll after 91 seconds of simulated absence ended the room. A failed final participant read still triggered deletion, and retry reconciled the end |

The focused backend run passed **3/3** checks. Two Express listeners, authenticated synthetic accounts, a disposable MongoDB replica, real signatures, transactions and a simulated LiveKit HTTP endpoint exercised the same pilot routes. The test verifies the provider method, room, scope, timeout and token expiry. It also covers invalid signatures, wrong room IDs, outsiders, attempted role override, account blocks in both directions, viewer attempts to moderate and end, failed room creation, end during provider failure and signed room closure. A separate mobile integration probe exercised the API against the same provider double. Media track counts in that probe are simulated.

## Contract and safeguards

All pilot operations use POST under the isolated `/live` mount. Successful app calls return `{success:true,data}`, require an activated session and disable response caching. The test harness is the only consumer in this API repository.

| Path | Purpose |
| --- | --- |
| `/start` | Host-only title of 3–120 characters. One active room per host. Resume returns the same stream. Recording is off |
| `/:id/join` | Reauthorize an admitted account, including reconnect. The server derives the role, identity and room and returns a short-lived ticket, host ID and pinned transport host |
| `/:id/sync` | Reconcile the active participant list and retrieve current or final counts, mute state and at most 25 recent visible comments |
| `/:id/comments` | Require an active, permitted participant. Trim to 1–300 characters and commit the comment and count in one transaction |
| `/:id/moderation` | Host mute, unmute or ban by approved viewer ID. Persist the decision and moderation record before eviction. Retry provider failures |
| `/:id/leave` | Evict the requesting viewer. Re-entry requires eligibility |
| `/:id/end` | Stop admission first, close the media room and atomically persist terminal counters. A failed close remains closed to joins |
| `/events` | Verify a signed provider event over the raw body. Require the matching room name and SID. Repeated joins add no duplicate identity. A late valid join can reconcile the final aggregate |

The cohort size bounds the stored ID sets. The pilot requires a sparse unique index on `livestreams` for `pilot.openHost`. The integration test creates it in its own database through schema initialization. There is no public index migration. The analytics worker skips these rows so legacy process-local counters cannot overwrite them. The reconnect timeout is evaluated on sync. Without polling or webhook delivery there is no autonomous cleanup promise.

Before any media trial, disable automatic room creation and check provider token revocation. Expiry alone does not terminate a connected participant. Verify that eviction prevents replay of an old join ticket on the selected provider. In particular, a self-hosted setup needs separate revocation verification. See [LiveKit room configuration](https://docs.livekit.io/intro/basics/rooms-participants-tracks/rooms/), [server permissions and eviction](https://docs.livekit.io/reference/other/roomservice-api/) and [access grants](https://docs.livekit.io/frontends/reference/tokens-grants/). The [webhook delivery contract](https://docs.livekit.io/intro/basics/rooms-participants-tracks/webhooks-events/) does not guarantee every short session is observed. Compare the persisted distinct count with provider connection records. A missing webhook combined with an unobserved visit, a session revoked outside the application, a provider outage, mismatched counts or any unauthorized publishing blocks expansion. A provider outage can delay media disconnection even when the API already denies access.

## Verification and cost

From the API repository with the actual port of a disposable local replica, run the following.

```powershell
$env:NODE_ENV='test'
$env:KRUVIQ_TEST_MONGO_URI='mongodb://127.0.0.1:47635/?replicaSet=rs0'
node -r ts-node/register/transpile-only --test src/tests/live-pilot.test.ts
```

The offline evaluator reads one JSON object from standard input. Supply the same currency and window throughout. Use actual reconciled seconds of received video, excluding host time, outages and duplicate connections. Include transport and egress, infrastructure and moderation costs exactly once. Amounts are integer millionths of one currency unit. Compare the unrounded total per delivered viewer-minute to the approved budget.

```powershell
Get-Content -Raw .\pilot-window.json | node dist/modules/live-analytics/pilot-cost.js
```

The synthetic evaluator test uses `currency` set to USD, `reconciledViewerSeconds` of 120, `mediaAndEgressMicros` of 600, `infrastructureMicros` of 100, `moderationMicros` of 300 and `ceilingPerViewerMinuteMicros` of 500. It reports 500 at the exact boundary. One extra unit of cost crosses the ceiling and displays 501. Missing costs or zero viewer time produce `insufficient-evidence`. Only a within-budget result exits successfully. These arbitrary numbers test arithmetic and are unrelated to provider pricing. No invoice, budget or reconciled viewer-time evidence was available.

Keep this path unmounted until real host and viewer devices, disconnect and reconnect, forced ban and replay, final analytics, provider access revocation, privacy and deletion handling, moderation capacity, full cost and network results pass review. To stop a future controlled trial, stop new admissions, close its rooms, remove the isolated mount and retain provider records for reconciliation under the approved retention policy.
