# LIVE session revocation verification

## Decision

The authenticated pilot stays unmounted in the public API and absent from the released mobile graph. The [original pilot](P3-LIVE.md) covers host and viewer grants, moderation, reconnect, distinct counts and costs. This check addresses an authorization gap when an account remains eligible but its device or login has been revoked.

## Evidence

In a controlled test, two viewers had joined. After one API token was revoked, the previous implementation still counted **2 viewers** at the next synchronization. The expected count was 1. The same test now observes **1 viewer** and confirms the transport adapter removed the revoked participant. A repeated signed join for that identity triggers removal again. Disabling the other viewer's device reduces the count to 0. After a fresh valid admission, changing the host's token version ends the room with zero remaining participants. The final record retains the aggregates and releases the admission session map.

The two Express listeners share a disposable MongoDB replica set. The test uses signed HTTP access tokens, signed media grants, real revocation records and a simulated media control plane. These timings and counts do not demonstrate provider enforcement.

## Mechanism

- A current room ticket records the binding for that admitted identity. The hidden map holds the device session ID, expiry, token version and a digest. No bearer token is retained. A ticket cannot outlast the remaining API session or exceed 90 seconds.
- The room has one host and at most 25 invited viewers. Synchronization rechecks their device activation, account status, token version, expiry and blacklist in bounded queries. Existing block, audience and moderation checks still apply. A revoked host closes the room. A conditional write protects a newer host grant during closure.
- A signed provider join checks live admission again. A leave removes that viewer's binding. Reconnection needs a fresh successful join. Finalization unsets the live session map. The map is excluded from ordinary reads.
- The new tests run in `src/tests/live-pilot.test.ts` with the regular backend suite. They also verify that rejected media calls do not leak provider error bodies. The mobile and API integration probe remains in `scripts/tests/live-pilot-http.cjs` in the mobile repository.

## Open release checks

Enforcement occurs on an authenticated synchronization or relevant signed provider event. A client that never polls, a missed callback, or provider downtime can delay eviction. There is no guarantee of immediate disconnection outside the controlled test. Check revocation and replay directly on the intended provider, including an independent device with a previously issued ticket. Verify closed-room behavior, room cleanup with no connected app, privacy retention, staffed moderation and disconnection times before considering any rollout. No third-party room, account or invoice was used.

The cost gate still requires actual reconciled viewer seconds, provider charges, infrastructure and moderation costs and an approved ceiling in the same currency. The synthetic boundary tests alone never authorize a broadcast. Use the [pilot cost procedure](P3-LIVE.md) for a reviewed window. Any authorization, reconciliation or safety failure blocks expansion.

