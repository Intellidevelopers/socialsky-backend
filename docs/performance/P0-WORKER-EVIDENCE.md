# P0 video, job and recovery evidence

## What passed locally

Rerun on Windows on 15 December 2026 with Node 22.23.4, FFmpeg 6.1.1, FFprobe build 2296078397 and a disposable MongoDB 8.2.6 single-member replica set. The before measurements used the original application on the same machine. No production credentials, push devices, buckets, live users or deployment were involved.

| Acceptance check | Before | After |
| --- | --- | --- |
| All four original sound fixtures return playable variants using only uploaded bytes | 0 of 4 fully playable. One conversion failed. All 9 returned variants lacked an initialization object. | 4 of 4 playable. All 8 variants have initialization and segment objects. |
| Original + selected soundtrack with original volume zero | 0 of 3 variants carried video, even after supplying the missing local initialization files | 2 of 2 decode all 90 video frames and carry audio |
| Silent input + selected music | Conversion failed on missing original audio | 2 of 2 decode all 90 frames with selected audio |
| Silent input without music | Master advertised AAC | No AAC declaration or audio track |
| Avoid duplicate outputs on the portrait fixture | Source and 720p had identical dimensions and segment sizes. Two preview PUTs and 12 total writes per returned job. | Source and 480p only. One preview PUT and 11 total writes including the missing init objects. |
| Three pushes without event IDs | 1 queued and 2 duplicate-key failures. One BSON null key. | 3 queued with zero null keys |
| Complete a claim after expiry, before another worker takes it | Accepted | Rejected |
| Replay one notification 20 times in parallel | Event deduplication absent | 1 job |
| Provider outage and ticket tracking | Send errors swallowed, no receipt jobs | 3 attempts then visible dead job. A partial send retried only 1 of 2 recipients. Two receipt jobs recorded 1 success and 1 rejection. |
| Repair a legacy orphan on two concurrent runs and repeat | No repair command | 1 recovered job. Preserved selected soundtrack and zero original volume. No changes to existing work or a missing soundtrack. |

The original audit fixture was a three-second 720 × 1280 H.264 video at 30 fps. Its 440 Hz original track, silent copy and 660 Hz selected track were generated locally. The original probe supplied known input dimensions and duration. The patched service used the actual probe binary. The storage double recorded each PUT by key. A separate FFmpeg decode used only the resulting stored files. For comparison, the old probe also attempted decoding with missing init bytes rescued from the working directory. Rescued decodes do not count as playable storage.

## Regression suite and limits

Run `npm test` in the backend with `KRUVIQ_TEST_MONGO_URI` set to a disposable `mongodb://127.0.0.1:PORT/?replicaSet=rs0`. Put both media binaries on PATH or set `FFMPEG_PATH` and `FFPROBE_PATH`. The tests require the tools and replica set in CI. A local run without prerequisites can skip the respective integrations. The test runner creates fresh compiled output, and the replica suite uses a random test database.

- `src/jobs/tests/hls.test.ts` decodes 13 variants and 8 previews across eight scenarios. It measures the presence of the two test tones, covers a 90° rotated clip, six-frame short clip and variable frame rate, checks the advertised dimensions and asserts unique upload keys with the master last. It rejects missing, empty or unsafe playlist references, invalid video, a declared type mismatch, 40.04 seconds, 100 MiB plus one byte and a simulated failed initialization-object PUT.
- `src/jobs/tests/job-reliability.test.ts` passed eight MongoDB subtests. These cover independent and repeated jobs, a two-worker race, a final expired lease, bounded provider errors, ticket checkpoints and receipts, revoked visibility, stale process heartbeats, interrupted encoding, cancellation, deadlines, single publication and concurrent legacy repair. Lease expiry is forced by changing the fixture timestamp. Restart is simulated by reclaiming the persisted job. No wall-clock device or network speed claim follows from these checks.
- The worker reads a remote source once into a size-limited temporary file. FFmpeg receives only local paths. Output has an attempt-specific prefix, validated segment references and actual AVC configuration. Invalid or cancelled generations cannot move the post to ready. A failed or stale PUT may leave unreferenced attempt files. Reconcile these only against current playback keys after the retention window.
- A worker heartbeat runs every 15 seconds after recovery checks. Health becomes stale after 60 seconds and heartbeat documents have a 300-second TTL. Pending videos are checked against their recorded deadline on the sweep and on status access. Deploy the additive index catalog before workers. An offline worker cannot advance state until an API status check or recovery.
- Provider acceptance and device display are different outcomes. Delayed receipt checks start after 15 minutes and have five attempts. A rejected receipt becomes a dead receipt job linked by `payload.sendJobId`. Retrying receipts does not resend messages. An abrupt process loss between provider acceptance and MongoDB checkpoint can still repeat an external delivery. Event deduplication lasts for the job retention window.
- The existing unique sparse index remains compatible. An old explicit null occupies one index entry but no longer competes with omitted keys. Inspect for duplicate persisted keys before building an absent unique index. Do not drop existing indexes to bypass conflicts.

## Recover legacy queued or processing videos

Use the backend build matching the worker. Set `DB_URI` explicitly to the intended isolated target through the operator environment. The command disables automatic index and collection creation. Start with a dry run.

```sh
npm run build
node scripts/recover-stranded-videos.js --limit=25
```

Review the returned post IDs and actions. A missing file reference, untrusted source or dangling sound needs manual reconciliation. `existing-job` includes terminal records, which require diagnosis before any requeue. A non-null `next` value is the exclusive cursor for the next batch. A dry run does not reserve a batch. Review again if data changed.

After validating backups, indexes, the source objects and worker readiness, an authorized operator can apply one bounded batch. Apply the first batch without `--after`. For subsequent batches use the returned cursor. Pause incompatible legacy producers before repair.

```sh
node scripts/recover-stranded-videos.js --apply --limit=25
node scripts/recover-stranded-videos.js --limit=25 --after=REPLACE_WITH_CURSOR
```

Only undeleted videos still queued or processing without a deadline qualify. A conditional update and job enqueue commit together. Concurrently updated posts are skipped. The first successful run sets a 30-minute deadline, which excludes the post from later runs. The script does not edit ready videos, purge assets or call providers. Follow each recovered post to ready or explicit failure. Review dead jobs before considering a rollback.

## Diagnose old ready videos with sound but no picture

Use a private staging copy of the entire stored generation. Resolve every variant URI relative to the master and every `EXT-X-MAP` and segment URI relative to its variant. Check that each object exists, has nonzero bytes and belongs to that generation. Never fill in a missing initialization file from a worker directory or another post. Missing initialization data and an audio-only encode are separate defects.

For each variant, replace the example filename with its local path. Keep the directory offline and use only local file references.

```sh
ffprobe -v error -protocol_whitelist file -count_frames -show_entries stream=codec_type,codec_name,width,height,nb_read_frames -of json source.m3u8
ffmpeg -nostdin -v error -xerror -protocol_whitelist file -i source.m3u8 -map 0:v:0 -map "0:a:0?" -f null -
```

A healthy variant has H.264 video, positive decoded frame count, the expected orientation and resolution, and AAC only when audio was intended. A missing video stream, zero frames, missing initialization object or decode error is a failed generation. Preserve the current post and URLs for audit. Recover the original upload and exact sound settings, encode to a new isolated prefix, and verify every variant before an authorized compare-and-set switch of the playback pointers. Keep the prior generation until client and CDN checks pass. Never repair this by relabeling an audio-only playlist or overwriting a shared `init.mp4`. If the source or selected sound is missing, flag it for the owner instead of silently substituting another track. The orphan command intentionally excludes ready rows.

## Image, restore and rollback qualification

The previous build copied the entire working directory, ran `npm install` and exposed MongoDB on a host port. The new build allowlists inputs, uses `npm ci`, prunes development dependencies, pins base image digests and runs as the Node user. The Alpine media package still comes from its package repository. Record the final image digest and actual tool versions with each release. Development Compose binds HTTP to loopback, keeps MongoDB off host ports, initializes only a fresh replica set and waits for a writable primary. A local `.env` is optional at runtime. Never use development Compose as production infrastructure.

The local machine had no Docker engine or MongoDB Database Tools. YAML parsing and JavaScript syntax checks passed. The native restore, container bootstrap and restart gates are configured in `.github/workflows/backend.yml` and remain unverified locally. CI builds the runtime, checks user and image contents, boots API and worker, and restarts the worker. It runs `node scripts/restore-drill.js --docker-fixture` against its disposable loopback container. For an isolated local replica with `mongodump` and `mongorestore` installed, run `node scripts/restore-drill.js` with the same test URI. The drill seeds three synthetic records under a random database name, archives them in memory, restores to another random name and verifies document equality, unique index enforcement, claimability and isolation. It reports timings and archive size. It leaves both synthetic databases in the disposable environment and never uses an application backup or drops data.

Before production rollout, restore a recent approved encrypted snapshot and the associated media versions into an isolated staging environment with outbound notifications disabled. Verify the catalog, post-to-job references, sampled original and HLS files, dead-job alerts and fresh worker heartbeats. Measure snapshot age, restore duration and recovery after a controlled worker loss and database interruption against the agreed recovery objectives. CI fixture timings cannot certify recovery of production data. Retain the previous compatible image digest and backup. To roll back, pause producers, drain workers, preserve pending jobs and indexes, then start the prior compatible worker before resuming compatible producers. Check heartbeat, queue age and publication counts. Do not run an old worker that writes null dedupe keys or ignores the new receipt job type against the live queue. Use a compatible fix-forward build if replay would corrupt work.

