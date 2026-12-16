# P3.1 · Realtime delivery and recovery

## Acceptance and evidence

A two-process test used independent HTTP listeners, Socket.IO room maps and connection pools against a disposable MongoDB replica set. The control was the P2 working copy. The first assertion failed with one local alert, zero remote alerts and no unrelated deliveries. The combined checks use real WebSocket frames. The separate mobile test uses the installed Socket.IO client, mobile stores, Axios authentication and the HTTP API.

| Check | Expected and observed with the relay |
| --- | --- |
| Same user on the writing and second node, with an unrelated viewer | One alert on each authorized connection, zero on the unrelated connection |
| Uncommitted writes, account block and missing post | Zero delivery from the aborted transaction. No blocked message or alert. History excludes the missing post |
| Remote conversation | A sent message arrives once. Only the sender receives the temporary ID on the socket and in message history. Edited text, per-viewer reactions, delete-for-all and delete-for-me are checked separately |
| Read privacy | Two of three messages have receipts enabled. The sender receives exactly two receipt events, the reader zero |
| Processing worker | One private video status change reaches the owner's second node |
| Restart | One alert written while the second process is down appears once in protected history. The next live alert arrives once |
| Failed delivery-policy lookup | One relay reset. No delivery on the affected node. The independent node continues. A fresh connection receives the next alert once |
| Session storage unavailable | No delivery without verification. The actual mobile client reconnected automatically and ran one reconciliation. It recovered the missed row and reached two unread after the next live alert |
| Device removal and token revocation | Both idle connections closed on the second node. The actual mobile client stopped retrying on logout |

The tests inject a lookup failure and a session-store error. They do not measure a regional outage, prolonged replica lag, peak fan-out or real mobile handovers.

## Integration

`SOCKET_COMMITTED_RELAY` is false by default. With it enabled, an API node opens one database change stream before admitting clients. It needs replica-set support and permission to watch the application database. There is no new queue, dependency or persisted event copy. A second node has its own stream. Each reader receives routing fields and identifiers, re-reads the underlying data and checks current audience, consent, notification settings and socket session as applicable. The writer suppresses direct echoes for the same durable event types. In relay mode a send and its conversation update commit together. Failure of the conversation update rolls both back. The normal single-node path does not require a transaction for sends.

Clients retain the existing event names. For batch reads the relay uses per-message `message_seen` events for eligible rows. Receipts skip quote and profile population, and skip chat reads on nodes without the sender. Message history adds an optional sender-only `tempId` up to 128 characters to reconcile local sends. Quotes, inbox previews and other participants do not receive it. Typing and presence remain local. No global presence promise is added.

The stream driver handles resumable interruptions. A terminal stream or policy failure suspends admission, closes transports and retries with a delay from 500 ms up to 15 seconds. Revoked sessions get a permanent disconnect. A temporary session-store failure closes only the transport. On return, the mobile client refreshes the alert head, unread count, inbox and the open thread, with one in-flight recovery and at most one queued follow-up. Duplicate connects add no request. Recovery is bounded by the existing pages. Older content remains cursor-paged. Offline clients have no guaranteed per-frame replay. Use authorized HTTP history as the source of truth.

## Rollout

The Realtime team owns the switch. Review before **15 January 2027** and leave disabled unless a two-node deployment needs it and meets the gates. Keep router and worker versions compatible. Upgrade mobile clients with reconnect support before expanding. Test the oldest supported version and long gaps on a controlled network. Size the connection pool for one extra cursor per API process. Each process inspects changes in order, so measure receipt bursts, session lookups, database reads, commit-to-screen latency and reconnect load under representative traffic.

Observe `socialsky_socket_adapter_info` for `mongo-stream` and `recovering` and `socialsky_socket_events_total` for `relay_reset` and `relay_processed`. The processed counter counts inspected changes, including those with no local recipients. It cannot measure user-visible success. Any unauthorized delivery, persistent recovery, repeated rows or failed reconciliation stops expansion. Drain to one healthy API node and restart with `SOCKET_COMMITTED_RELAY=false` to return to local delivery. Keep HTTP history, session checks and audience checks active. Multiple independent memory-only nodes still have the original delivery gap.

## Reproduction

Use Node 22 and a disposable loopback MongoDB replica named `rs0`. Replace the example port with the local one. The tests restrict their database operations to uniquely named test databases.

```powershell
$env:NODE_ENV = 'test'
$env:KRUVIQ_TEST_MONGO_URI = 'mongodb://127.0.0.1:47635/?replicaSet=rs0'
node -r ts-node/register/transpile-only --test --test-timeout=120000 src/tests/realtime.test.ts
node -r ts-node/register/transpile-only --test --test-timeout=100000 ../socialsky/scripts/tests/realtime-http.cjs
```

