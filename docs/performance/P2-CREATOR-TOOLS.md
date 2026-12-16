# P2.2 · Editing and publication

## Acceptance and measured results

The comparison uses the P1 working copy before P2 changes. Local database and native-adapter fixtures are independent of the real codec run. A missing feature has no historical success rate.

| Acceptance check | Before | After |
| --- | --- | --- |
| Edit a saved draft after a cold start | One pending upload, no editable library | Text and media edits restored in a new module graph. A failed write and a sign-out during save kept the preceding revision |
| Retain edits through an unavailable sound | Pending uploads offered only retry or discard | Discard left the saved edit and its source intact. A replacement mix published and the verified success removed the local record |
| Disk copies of the same source | The pending outbox copied each submitted source | A save, resave and submission of saved media use one durable copy. The tests observe one file after a failed submission |
| Three-second source, select 1.00–2.75 s | 3.00 s, first frame red | 1.75 s reported and measured by FFprobe, first frame blue in the HLS stream and generated preview |
| Cover at 2.25 s | Opening red frame, RGB 254/0/0 | Green in all three sizes, largest RGB 1/128/1 |
| Select the last section of a 45 s source | Source rejected over 40 s | An explicit 42–44 s selection produces 2 s. The same source without a selection is rejected |
| Mix and audience | Details preview played the unmodified clip | Preview adapter seeks to 1.00 s, uses 25% source and 50% music, stops at 2.75 s and returns to the cover. Both encoded outputs pass a 1.7–2.3 ratio check for the 660 Hz and 440 Hz tones |
| Owner history and recovery | No owner history or manual processing retry | Two concurrent requests create one additional job and no duplicate post. A stale worker cannot claim the new attempt. A peer receives 404 on retry and detail. The owner sees one recovered video |
| Rights after a job is queued | Five stale or unauthorized tracks published | Zero of five began encoding, and removing a sixth during encoding prevented publication |

The API test uses a storage adapter and applies a controlled worker result to measure the recovery transition. It verifies the same video ID, selected mix, clip, private audience, disabled comments and disabled Reel flag across the initial job and retry. It also verifies the single manual retry ceiling after a terminal failure. Actual FFmpeg output is verified separately in the codec test. The fixture recovered one of one failed videos. This is a functional check, not a field success rate.

## Product behavior

- **Save draft** stores the media and the editing settings under the current account and environment in the app's private documents directory. A newly written revision is moved into place before the previous manifest is retired. Failed writes clean up new files. Resaving a caption, mix or cut reuses the existing source. Creator studio lists drafts without a history request. Drafts stay local to that installation.
- The pending outbox keeps its submission key across retries. A linked draft is locked for editing while that upload is pending. Discarding the upload preserves the saved edit. Completion requires the published post and, for video, a ready state with playback. Successful publication retires the saved edit. Deletion of a saved edit is a separate action.
- The composer reads source duration from the video player. A longer recording needs explicit confirmation. Trim start, exclusive end and cover use integer milliseconds on the source timeline. The picker has a timeline and 100 ms and 1 s controls. The source can be at most ten minutes and 100 MiB. The published selection can be at most 40 s. All upload transports preserve the edit. The worker checks actual media duration and rejects invalid bounds. Neither the client nor the worker silently trims a long source.
- The complete original is transferred for server processing. Trimming does not reduce upload bytes. The preview reuses the paused cover player. The worker seeks on the original timeline, starts music at clip time zero and builds HLS, posters and the short preview. Only published renditions are intended for viewers. A native preview time callback runs every 50 ms. Physical frame accuracy, audio focus and drift are still device checks.
- [Sound details](P2-SOUND-DETAILS.md) describes attribution, clip paging and reuse. The sound library no longer inserts development music on reads. Reuse requires a licensed entry or an original uploaded by the caller. [Worker eligibility](P2-SOUND-WORKER.md) covers stale jobs and recovery.
- Authenticated `GET /posts/me/publications` returns a bounded owner-only summary and cursor. Studio requests 20 at a time. The displayed completion fraction is ready videos divided by videos currently loaded. Recovery is ready retried videos divided by retried videos in the same sample. Automatic and manual processing retries count, with each video counted once. In-flight results and deletion affect both fractions. The app does not claim an account-wide or cohort conversion rate.
- `POST /posts/:id/retry` checks the owner, source, soundtrack and current failed state. A transaction reserves the new cycle and writes its job together. Existing worker lease, deadline and deduplication protections still apply. Repeated requests for the same manual attempt while queued, processing or ready return its status. Invalid files require a new selection.

## Repeat the checks

With a disposable loopback replica, `NODE_ENV=test`, `KRUVIQ_TEST_MONGO_URI`, `FFMPEG_PATH` and `FFPROBE_PATH` set, run these commands in the API checkout.

```powershell
node -r ts-node/register/transpile-only --test src/tests/creator-p2.test.ts src/jobs/tests/creator-edit.test.ts src/jobs/tests/video-sound.test.ts
```

In mobile, run the following checks.

```powershell
node --test scripts/tests/creator-tools.test.cjs scripts/tests/post-session.test.cjs scripts/tests/multipart.test.cjs scripts/tests/sound-details.test.cjs
```

The mobile fixtures use native and transport adapters. Confirm on Android under low storage, account switch, backgrounding, network interruption, process termination and re-entry. Verify the first and final frames, cover, sound balance and private playback on a second account before rollout.
