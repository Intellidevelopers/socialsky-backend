# P2.3 Notification preferences

## What must hold

A social opt-out must prevent new matching activity records, notification socket events and push jobs. A job queued earlier must check the latest settings and registered token again before each delivery attempt. Allowed alerts must still reach the provider. Changes must leave old activity, messages, message sync and account recovery intact.

The mobile screen must show confirmed settings, preserve them when a write fails, support retry, and prevent duplicate changes while a request is outstanding. Login alerts are controlled by the separate login security preference, including while social alerts are paused.

## Local measurements

The same event fixture ran against the working tree before and after P2.3. It exercised authenticated settings requests, notification and direct push services, MongoDB jobs and a worker against a disposable local replica set. The socket emitter and Expo send method were replaced with recorders. Mobile checks ran screen code against in-process React Native and API adapters.

| Scenario | Before | After |
| --- | ---: | ---: |
| New activity rows for 11 disabled social events | 11 | 0 |
| Matching notification socket emissions | 11 | 0 |
| Queued push jobs for those events plus four disabled chat and story interactions | 15 | 0 |
| Provider sends for one queued like disabled before dispatch | 1 | 0 |
| Switches displayed without a successful initial settings read | 6 | 0 |
| Incorrect switch values after a rejected change | 1 | 0 |
| PATCH requests for two rapid changes during one write | 2 | 1 |

An enabled follow submitted twice produced one activity record, one socket emission and one provider call. The fixture also exercises revoked login alerts, a rotated token, an accepted chat, a pending chat, a deleted message, a revoked story subscription and an opt-out during the worker heartbeat. The existing job suite covers partial sends and retries. The targeted API and job run passed 18 tests. The mobile run passed 5.

## Delivery rules

- Pause silences social activity and pushes. Resuming preserves each category choice.
- Likes cover posts, comments and replies. Comments include replies. Mentions cover every mention variant. Follows, saves and profile views each have their own switch.
- Direct messages include shares. Story likes also require likes enabled and story replies also require comments enabled. Pending requests never qualify as accepted chats.
- Creator updates cover posts, reels, live alerts and subscribed stories. The worker verifies the relevant follow or story subscription and existing audience restrictions.
- Legacy accounts retain enabled defaults for missing categories. A legacy untyped push batch can only reach an unambiguous registered token whose owner has no social opt-out. Unknown typed events are suppressed.

Roll out the API and worker together before enabling the new mobile controls. Settings use the existing user document. No backfill or new index is required. Older API responses expose only the original six switches on mobile. The worker cannot recall an alert already handed to the provider. An opt-out concurrent with the final database read or provider handoff may still allow an in-flight alert.

## Reproduction

Use an isolated local MongoDB replica set named `rs0` and run from the backend root. The fixture checks the local address, uses a generated database name and drops only that database.

```powershell
$env:NODE_ENV = 'test'
$env:KRUVIQ_TEST_MONGO_URI = 'mongodb://127.0.0.1:47634/?replicaSet=rs0'
node -r ts-node/register/transpile-only --test --test-timeout=90000 src/tests/notifications-p2.test.ts src/jobs/tests/job-reliability.test.ts
```

Run `node --test scripts/tests/notifications-p2.test.cjs` in the mobile repository. These checks do not measure physical Android behavior, network latency or production Expo delivery.
