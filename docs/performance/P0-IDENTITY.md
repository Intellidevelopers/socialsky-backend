# Account access, financial containment and safety

## Current device sessions

A successful login immediately issues a signed session for the installation. The app performs push registration in the background. Push tokens are delivery addresses and do not authenticate requests. Session checks still enforce the signature, expiry, token version, account eligibility, revocation list and matching device ID. HTTP, sockets and LIVE use the same device membership rule. Older activation flags have no effect. The device OTP routes have been removed. Email confirmation and configured two-factor challenges still apply.

## Historical acceptance and measurements

These checks use an isolated loopback MongoDB replica set, real Express and Socket.IO polling requests, a test mail adapter and in-memory native storage adapters. The before column uses the previous route registrations and serializer behavior. No production account, email or payment was used.

| Area | Before | Acceptance and observed result |
| --- | --- | --- |
| P0.2 | The API mounted demo setup, payment simulation, public billing events, ad delivery and LIVE. Ten moderation endpoints checked only for sign-in. | All 10 tested withdrawn URLs returned 404. Zero LIVE event listeners on the connected socket. Zero payment or wallet transactions and zero balance on the new advertiser fixture. Non-staff received 403 on all 10 moderation endpoints. A report reviewer could not access ad review. |
| P0.4 | The former profile spread included the password hash, security settings, device list and history. | The 1,000-row history fixture serialized to 124,551 bytes using the previous document spread and 335 bytes using the new user DTO, a 99.7% reduction. Both zero and 1,000 rows had the same allowed fields. The test requires at most 5 KB and zero security fields. |
| P0.4 | Password reset verification could reuse the code. OTP records stored plaintext and had no failed-attempt ceiling. | One of 20 parallel OTP consumptions succeeded. Five failures locked the challenge. A reset code and its version-bound grant each succeeded once. A mismatched second-factor method failed. Password change and reset invalidated existing sessions. |
| P0.4 | Pending devices could use protected endpoints. Socket authentication relied on the JWT alone. Database outages looked like invalid credentials. | Pending access failed over HTTP and Socket.IO, then succeeded after verification. Removing a device disconnected its socket. A separate database version change prevented the next outbound message. Injected database failure returned 503. |
| P0.4 and P0.6 | Secure storage dropped the server device ID. A late profile fetch could restore a previous account. | Three mobile store tests passed. Pending activation survived restart with no protected request, offline refresh retained the activated account, and a delayed A response could not overwrite B in memory or storage. |
| P0.5 | Secondary feeds could return raw media, engagement documents and stale cached rows. Historical shares could remain in inbox previews. | The authorized fixture appeared on all six tested surfaces without source markers or raw activity arrays. After suspension none returned it. Tests cover ranking, hashtag feed, search, trending, recommendations and watch history. A restricted historical share produced no preview, quote, unread count or read receipt. |
| P0.11 | Blocking preserved follow edges. Reports had no staff decision or appeal path. Account deletion had no receipt or worker. | Blocking removed both edges and denied profile access in both directions. A second reviewer resolved an appeal, preserving the original decision. Deletion revoked access, queued one receipt-linked job and cleaned the fixture twice without deleting a peer account or its post. Provider review remained open. |

The profile byte comparison uses JSON for the user field alone. The test reconstructs the former serializer on the same seeded record. It excludes response headers and profile statistics. These are deterministic correctness checks and payload measurements. There is no device latency, production traffic or provider-delivery claim.

## Running the checks

- Backend tests live in `src/tests/identity.test.ts`. Set `KRUVIQ_TEST_MONGO_URI` to an isolated disposable loopback replica set using the format `mongodb://127.0.0.1:PORT/?replicaSet=rs0` and run `npm test`. The suite creates and drops a uniquely named database. Without this setting the integration cases are skipped.
- In the mobile checkout run `node --test scripts/tests/auth.test.cjs`. The tests execute the Zustand store with mocked native services. Actual Android SecureStore, process death, push and email delivery still require a device and staged providers.

## Rollout and recovery

Use a coordinated API and mobile release. Verify SMTP delivery, the shared signing key on all API replicas, the unique OTP email and purpose index, OTP TTL, receipt indexes, job deduplication and a running cleanup worker on a replica set before rollout. No deployment or production migration ran in these tests.

- Existing tokens without a server session ID require fresh sign-in. Password reset clients must pass the one-use reset grant. Release the updated API and app together.
- Existing accounts default to no staff capabilities. An authorized operator assigns `ads:moderate` and `reports:moderate` independently on the server. Each request reads current privileges from MongoDB. No public endpoint grants staff access. Keep demo setup, LIVE, ad delivery and billing routes unmounted until those services have their own verified release gates.
- Staff use `GET /reports/admin/pending` and `POST /reports/admin/:id/decision`. A dismissed report records the decision. A resolved report suspends the reported account or removes the reported content in the same transaction. Reporters can submit a single appeal via `POST /reports/:id/appeal`. A different staff reviewer handles the appeal. This is a reporter appeal workflow. Sanctioned-account recovery and staffing procedures still need operational review.
- `POST /auth/delete-account` verifies the password and commits access revocation, a receipt and the `erase-account` job together. A 202 response acknowledges the request. The cleanup worker inventories external references without URL query strings, removes local account records and owned content, then marks the receipt `review_required`. Review `ErasureReceipt.outstanding` and matching `ErasureAsset` records. Storage ownership, CDN invalidation, backups, shared or licensed media and safety or financial retention require operator verification. A stored URL alone cannot establish ownership. No provider deletion or retention exception was confirmed.
- Monitor pending receipts, failed and dead jobs, 401/403/503 counts and login completion. Pause rollout if users cannot receive codes. Preserve session revocations and receipts during rollback. Do not restore the former authentication middleware, public mutations or billing simulation.
