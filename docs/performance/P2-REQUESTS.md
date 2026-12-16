# P2.3 Message requests

## Acceptance criteria and results

The same synthetic identities and assertions ran against local HTTP, Socket.IO and a disposable MongoDB replica. The measured differences are safety and correctness counts. No production delivery, latency or handset performance is inferred.

| Probe | Before | After and required result |
| --- | --- | --- |
| Stranger sends by recipient ID, second stranger reuses an old empty chat ID | 201 and 201 | 403 and 404 |
| Side effects of these two sends | 2 messages, 2 ordinary Inbox entries, 4 socket dispatches | 0 messages, 0 entries, 0 dispatches |
| Eleven concurrent first attempts on one sender with a cap of ten | 11 allowed with the old two-write reset, measured after adding the endpoint | 10 allowed, 1 HTTP 429, 10 pending pairs, same distribution after concurrent expiry reset |
| Request review, invalid seen and typing events, story reply and direct share | No separate review path | 0 messages and 0 dispatches while pending |
| Two simultaneous accepts of one note | No decision path | 1 success, 1 stale decision, 1 saved note, 0 pre-existing read receipts |
| Established legacy conversation without a cached last message and a recipient-followed contact | Ordinary chat | Both sends return 201 and both appear in Inbox |

## Behavior

- Existing conversation history survives. A legacy row created by navigation alone does not grant permission. Otherwise the recipient must already follow the sender or explicitly accept. Following someone yourself never grants direct access. Existing visibility and block rules still apply.
- An unknown sender can send one trimmed, text-only introduction of 1–240 characters per pair via `POST /chat/requests` with `recipientId` and `note`. A retry cannot overwrite the note. Ten attempts per sender per hour include retries and validation failures. The shared rate limiter uses one atomic increment for an active window. A conditional reset only claims missing or expired windows. Concurrent contenders charge the winning window on duplicate key.
- `GET /chat/recipient/:recipientId` reports `access` for unsaved conversations. A request never creates an ordinary message until acceptance. No push, presence event, receipt, typing event or automatic message download is triggered by review. The recipient opens **Inbox → Message requests** on demand. `GET /chat/requests?before=…` reads at most twenty candidates plus one lookahead, filters visibility and returns a continuation even if filtering shortens a page.
- Only the recipient can `PATCH /chat/requests/:id` with `decision` set to `accept` or `decline`. A transaction moves the note to chat exactly once on acceptance. Decline clears the note and closes the pair to new attempts. Blocking also cancels pending requests. Reporting uses the existing user report flow. The sender sees a generic unavailable state for a closed pair.
- Mobile holds review pages in memory only while open. It loads on demand, preserves rows on failures, checks session identity, serializes actions and requires a confirmed chat ID before navigation. Opening the accepted chat resumes normal read behavior. A sender refreshes status explicitly or reopens chat. There is no background polling.
- The mobile composer no longer claims end-to-end encryption, which this server-side message store cannot substantiate.

## Reproduction and release

Use a disposable replica with an unrelated database per test. In the backend PowerShell terminal run the following with the actual loopback port.

```powershell
$env:NODE_ENV='test'
$env:KRUVIQ_TEST_MONGO_URI='mongodb://127.0.0.1:47634/?replicaSet=rs0'
node -r ts-node/register/transpile-only --test --test-timeout=90000 src/tests/chat-requests.test.ts src/modules/posts/tests/rate-limit-middleware.test.ts
```

The focused run passed 10 of 10 checks including the suite wrapper and existing atomic operator regression. In mobile, `node --test scripts/tests/message-requests.test.cjs scripts/tests/safety.test.cjs` passed all 10 checks, including 6 new request tests. Mobile tests use the actual TypeScript request state and transport with adapters. Rendering, gestures, background behavior and accessibility on a physical Android phone remain release checks.

Before enabling the mobile flow, verify the replica supports transactions, the partial unique `pairKey` index, the `requestRecipient/requestState/_id` listing index and both rate-limit indexes (unique key and TTL expiry). Drain old API and socket writers before accepting traffic on the new API. Legacy writers lack the consent checks. Reverting the client while retaining API enforcement prevents older clients from bypassing requests. Do not roll back to legacy writers while request records exist.
