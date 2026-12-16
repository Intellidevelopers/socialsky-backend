# Realtime release verification

## Decision

Keep `SOCKET_COMMITTED_RELAY=false` by default. The change targets read-receipt bursts. It adds no mobile protocol, new server dependency, delayed flush or persisted recipient cache.

## Receipt fan-out

The P3 reader performed a message lookup, conversation lookup, audience and privacy checks and fresh session checks for each receipt. A page of 20 sent messages marked read with two devices connected to the author caused **180 MongoDB find commands**. The queue handled these changes serially, holding up later alerts and revocations on the same cursor.

The updated reader groups consecutive receipt changes already buffered by the driver. It flushes before a different event, when the driver buffer empties or at 64 changes. It fetches the changed rows by ID once, groups by chat and author and rechecks consent, deletion, blocks, visibility of shared content, read membership and the reader's privacy setting. Each connected device must still pass its own current session check. Frames are emitted synchronously before yielding control. No decision survives the batch. No change to other event ordering or wire payloads is required.

The drill requires at most 45 find commands for the 20-row page, 20 distinct `message_seen` events on each authorized socket, zero on the unrelated socket and a hard cap of 64 frames per batch. Fragmented database batches and uncommon shares with additional permission checks may cost more. The limit applies to this specific fixture.

| Same page and sockets | P3 | Buffered receipts |
| --- | ---: | ---: |
| Message and chat lookups | 40 | 2 |
| User lookups | 80 | 4 |
| Follow lookups | 20 | 1 |
| Revoked token lookups | 40 | 2 |
| Total find commands | 180 | 9 |
| Last receipt observed by both devices | 1,007 ms | 132 ms |

The paired fan-out figures are from the first two local runs, both using the driver's default 30 s server selection timeout. Timing starts before the database updates the read markers and includes polling at 25 ms resolution. A single sample per version does not establish tail latency. The control failed later at the election check, after the fan-out measurements and payload assertions. The instrumented run logged a failed getMore, a resumed watch using `resumeAfter` and recovery in 30,845 ms despite the server becoming writable in 6,875 ms. Cursor cleanup on the old primary can wait on server selection. The application's connection policy already sets a 5 s selection timeout. The drill now matches its 10–50 pool, 5 s selection timeout and 45 s socket timeout. No application timeout changed.

## Controlled failover

The API-matched run passed on MongoDB 8.2.6. Two buffered groups accounted for 18 find commands. Both sender sockets received all 20 frames in 164 ms. This was a 90% drop in read commands relative to the original 180. The new primary became writable after 6,656 ms. Both sender sockets had their own authorized alert by 6,733 ms. The driver issued one replacement watch using `resumeAfter` and there were zero relay resets. A token-version change disconnected both sessions. No unauthorized alert arrived.

The isolated test starts three local MongoDB processes, checks each PID and forms a fresh replica set with a 3 s test election timeout. It waits for a writable primary and ready secondaries, then terminates only the primary child it started. P3's existing two-API test covers server restarts separately. The new test uses one API, three actual WebSocket connections and two sockets authenticated as the same sender. The drill requires automatic resume from the existing token and exactly one post-election alert per authorized socket within 15 s of the primary loss. The driver's resume must not cause a terminal relay reset. Advancing the sender's token version must then disconnect both sessions. The unrelated socket must receive only its own ordering barrier.

## Reproduce

From the API workspace on Node 22 with an installed local MongoDB server executable, run the following. The separate drill uses only newly allocated loopback ports, a unique test replica and a temporary directory. It ignores all database URI configuration.

```powershell
$env:NODE_ENV = 'test'
$env:KRUVIQ_TEST_MONGOD = (Get-Command mongod).Source
node -r ts-node/register/transpile-only --test --test-timeout=140000 scripts/test-realtime-failover.cjs
```

The focused run passed both realtime tests. The separate primary-loss drill passed one test. The regular `npm test` run includes the existing two-process test and a 64-frame batch boundary check. Use the [P3 loopback replica setup](P3-REALTIME.md) for that suite. The legacy test verifies Engine.IO v4 WebSocket framing, authentication, the event name and all four receipt fields. The latest mobile integration covers reconnect separately. Neither verifies a signed historical binary or carrier handoff.

## Remaining evidence and rollback

Measure receipt bursts, database operations, revocation delays, multi-process load and a production-like network partition on staging. Repeat on the oldest supported app and a low-memory handset, including gaps longer than the replica history. For any stale session, missed reconciliation, duplicate UI row or sustained delivery lag, stop expansion. Drain to one healthy API instance and turn off the relay. Keep session verification and protected HTTP history active.
