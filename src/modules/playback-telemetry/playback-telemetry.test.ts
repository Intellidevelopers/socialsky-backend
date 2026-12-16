import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose, { Types } from 'mongoose';
import { validationResult } from 'express-validator';
import { PlaybackTelemetry } from './playback-telemetry.schema';
import { playbackTelemetryService as service } from './playback-telemetry.service';
import { getPlaybackTelemetryMetrics as metrics } from './playback-telemetry.metrics';
import { recordPlaybackBatchValidation } from './playback-telemetry.validation';
import type { PlaybackTelemetryInput } from './playback-telemetry.types';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
const postId = new Types.ObjectId().toString();
const userId = new Types.ObjectId().toString();

test('playback batch limits, outcome and ID validation', async () => {
  const valid = { postId, eventId: 'abc:1', eventType: 'VIDEO_SESSION_ENDED', watchDurationMs: 3250, outcome: 'completed' };
  for (const patch of [{}, { outcome: 'bad' }, { eventId: 'file:///path' }, { watchDurationMs: -1 }, { watchDurationMs: 1e12 }]) {
    const req = { body: { events: [{ ...valid, ...patch }] } };
    for (const chain of recordPlaybackBatchValidation) await chain.run(req as any);
    assert.equal(validationResult(req as any).isEmpty(), !Object.keys(patch).length);
  }
});

test('partial unordered duplicates, two stalls, a terminal report, redaction and retention', {
  skip: !uri && !process.env.CI && 'Set KRUVIQ_TEST_MONGO_URI to a disposable loopback replica',
}, async t => {
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  const dbName = 'test_playback_' + new Types.ObjectId();
  await mongoose.connect(uri, { dbName });
  t.after(async () => {
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await PlaybackTelemetry.createIndexes();
  const indexes = await PlaybackTelemetry.listIndexes();
  assert.ok(indexes.some(i => i.key.expiresAt && i.expireAfterSeconds === 0));
  const trace: PlaybackTelemetryInput[] = [
    { postId, eventId: 'frame', eventType: 'VIDEO_FIRST_FRAME', startupLatencyMs: 225,
      metadata: { source: 'file:///private/clip', platform: 'android' }, errorMessage: 'file:///private' },
    { postId, eventId: 'start-1', eventType: 'VIDEO_BUFFERING_STARTED', rebufferCount: 1 },
    { postId, eventId: 'end-1', eventType: 'VIDEO_BUFFERING_ENDED', rebufferCount: 1, bufferDurationMs: 500 },
    { postId, eventId: 'start-2', eventType: 'VIDEO_BUFFERING_STARTED', rebufferCount: 2 },
    { postId, eventId: 'end-2', eventType: 'VIDEO_BUFFERING_ENDED', rebufferCount: 2, bufferDurationMs: 1500 },
    { postId, eventId: 'terminal', eventType: 'VIDEO_SESSION_ENDED', outcome: 'skipped', watchDurationMs: 3250 },
  ];
  await service.recordEvent(userId, trace[0]);
  const retry = { ...trace[0], startupLatencyMs: 99999 };
  assert.equal((await service.recordEvent(userId, retry)).duplicate, true);
  assert.deepEqual(await service.recordBatch(userId, [retry, trace[1], trace[2], trace[1], ...trace.slice(3)]),
    { accepted: 5, duplicates: 2 });
  assert.deepEqual(await service.recordBatch(userId, trace.slice().reverse()), { accepted: 0, duplicates: 6 });
  const result = metrics();
  assert.equal(result.accepted, 6);
  assert.equal(result.duplicates, 9);
  assert.equal(result.skips, 1);
  assert.equal(result.watchDurationMs, 3250);
  assert.equal(result.totalRebuffers, 2);
  assert.equal(result.startupLatencyMs.p95, 225);
  assert.equal(result.bufferDurationMs.p95, 1500);
  assert.equal(result.byEventType.VIDEO_BUFFERING_STARTED, 2);
  const rows = await PlaybackTelemetry.find().lean();
  assert.equal(rows.length, 6);
  assert.ok(rows.every(row => row.expiresAt && row.createdAt &&
    Math.abs(row.expiresAt.getTime() - row.createdAt.getTime() - 14 * 86_400_000) < 5000));
  assert.doesNotMatch(JSON.stringify(rows), /private/);
  assert.equal((await service.recordEvent(new Types.ObjectId().toString(), trace[0])).duplicate, false);
});
