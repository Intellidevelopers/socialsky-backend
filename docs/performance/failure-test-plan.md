# Failure test plan

The failure-smoke harness validates that the API reports reliable health and degrades predictably without an external cache service.

## Default check

`npm run failure:smoke` verifies that `/health/metrics` exposes API, MongoDB, queue, worker, socket, and playback telemetry sections.

## Optional drills

| Drill | How to run |
| --- | --- |
| MongoDB job worker outage | Stop the worker process, set `EXPECT_QUEUE_OUTAGE=true`, then run `npm run failure:smoke`. |
| Object-storage outage | Misconfigure storage in staging, set `AUTH_TOKEN` and `EXPECT_STORAGE_OUTAGE=true`, then run `npm run failure:smoke`. |
| Partial upload completion | Set `AUTH_TOKEN`; the harness submits a completion request for a missing object and expects a controlled error. |
| Duplicate playback telemetry | Set `AUTH_TOKEN` and `POST_ID`; the harness submits the same telemetry event twice and expects the second response to be marked duplicate. |
| Transcode failure metrics | Trigger a controlled failed media-processing job, set `EXPECT_TRANSCODE_FAILURE=true`, then run the harness. |
