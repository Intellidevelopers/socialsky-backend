# P2.2 Sound eligibility at publication

The worker must use the soundtrack approved for this video. A licensed track or the creator's own upload can publish. A missing or changed asset, a different track ID, a test track or another creator's private upload must leave the video unpublished. Recovery must preserve a chosen soundtrack, even when the selected record has since disappeared.

| Disposable replica fixture | Before | After |
| --- | ---: | ---: |
| Encoder starts for five disallowed tracks changed before claim | 5 | 0 |
| Ready videos for those same five jobs | 5 | 0 |
| Ready videos after the track was deleted during encoding | 1 | 0 |
| Legacy videos requeued from an owned upload, a foreign upload and a test track | 3 | 1 |
| Licensed and owner-uploaded controls published | 2 | 2 |

New jobs carry the selected ID and URL. A legacy job without an ID must match the URL on the current raw post reference. The worker checks eligibility before encoding, before uploading the generated media and inside the transaction that marks the video ready. The stranded-video scan checks the batch of sound records before requeueing. Startup recovery checks the raw post reference because a missing populated sound can resemble an intentional original-audio selection.

Run from the backend root with a disposable loopback replica set.

```powershell
$env:NODE_ENV = 'test'
$env:KRUVIQ_TEST_MONGO_URI = 'mongodb://127.0.0.1:47634/?replicaSet=rs0'
node -r ts-node/register/transpile-only --test --test-timeout=90000 src/jobs/tests/video-sound.test.ts src/jobs/tests/job-reliability.test.ts
```

The fixture substitutes local recorders for encoding and storage. It verifies database publication state and worker decisions. Rights changes after publication, edits to the bytes behind an unchanged URL and removal of already-uploaded objects are outside these checks.
