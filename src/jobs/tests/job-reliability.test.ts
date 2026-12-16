import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose, { Types } from 'mongoose';
import { JobModel } from '../models/job.model';
import { JOB_TYPES, JobType } from '../constants/job-types';
import { jobService } from '../services/job.service';
import { LeaseLostError, PermanentJobError } from '../services/job.retry.service';
import { queueService } from '../../shared/queues/queue.service';
import { handleSendPushNotification, handleCheckPushReceipts, pushProvider } from '../handlers/notification.handlers';
import { handleTranscodeHls } from '../handlers/media.handlers';
import { getWorkerHealth, removeWorkerHealth, reportWorkerHealth } from '../services/worker-health.service';
import { hlsService, InvalidVideoError } from '../../shared/services/hls.service';
import { storageService } from '../../shared/services/storage.service';
import Post from '../../modules/posts/posts.schema';
import { postRepository } from '../../modules/posts/posts.repository';
import { Sound } from '../../modules/sounds/sound.schema';
import { User } from '../../modules/auth/auth.schema';
import { Follow } from '../../modules/follow/follow.schema';
import { Story } from '../../modules/story/story.schema';
import { mentionService } from '../../modules/mentions/mention.service';
import { notificationService } from '../../modules/notifications/notifications.service';
import { recoverStrandedVideos } from '../services/video-recovery.service';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
const push = { pushTokens: ['ExpoPushToken[a]'], title: 'fixture', body: 'local' };
const context = { workerId: 'worker', heartbeat: async () => {} };

async function claim(type: JobType) {
  const row = await jobService.claimNextJob({ workerId: 'worker', leaseMs: 60_000, types: [type] });
  assert.ok(row, type);
  return row.toObject();
}

test('persistent jobs on a disposable replica set', {
  skip: !uri && !process.env.CI && 'Set KRUVIQ_TEST_MONGO_URI to a disposable loopback replica',
}, async t => {
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  const dbName = 'test_jobs_' + new Types.ObjectId();
  await mongoose.connect(uri, { dbName });
  t.after(async () => {
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Promise.all([JobModel.init(), Post.init()]);
  // Match legacy batches to currently registered synthetic device tokens.
  await User.collection.insertMany(['a','b'].map(label => ({
    _id: new Types.ObjectId(), username: 'worker_' + label, email: label + '@example.test',
    isEmailVerified: true, pushToken: 'ExpoPushToken[' + label + ']',
  })));

  await t.test('independent jobs coexist and twenty replays have one winner', async () => {
    await Promise.all([1, 2, 3].map(n => queueService.enqueuePushNotification({ ...push, body: String(n) })));
    assert.equal(await JobModel.countDocuments({ dedupeKey: { $exists: false } }), 3);
    await Promise.all(Array.from({ length: 20 }, () =>
      queueService.enqueuePushNotification({ ...push, eventId: 'stable' })));
    assert.equal(await JobModel.countDocuments(), 4);
    await JobModel.deleteMany({});
  });

  await t.test('race, lost lease and final crash permit no stale writes or extra attempts', async () => {
    const type = JOB_TYPES.FLUSH_VIDEO_VIEWS;
    const job = await jobService.enqueue(type, { postId: 'fixture' }, { maxAttempts: 2 });
    const attempts = await Promise.all(['w1', 'w2'].map(workerId =>
      jobService.claimNextJob({ workerId, leaseMs: 60_000, types: [type] })));
    assert.equal(attempts.filter(Boolean).length, 1);
    const first = attempts.find(Boolean)!;
    await JobModel.updateOne({ _id: job._id }, { $set: { lockExpiresAt: new Date(0) } });
    assert.equal(await jobService.heartbeat(job._id, first.lockedBy!, 1000), false);
    assert.equal(await jobService.completeJob(job._id, first.lockedBy!), false);
    const second = await claim(type);
    assert.equal(second.attempts, 2);
    assert.equal(await jobService.failJob(job._id, first.lockedBy!, 'stale'), null);
    await assert.rejects(jobService.checkpoint(first.toObject(), { stale: true }), LeaseLostError);
    await JobModel.updateOne({ _id: job._id }, { $set: { lockExpiresAt: new Date(0) } });
    assert.equal(await jobService.claimNextJob({ workerId: 'w3', leaseMs: 1000 }), null);
    assert.equal(await jobService.expireExhaustedClaims(), 1);
    assert.equal((await JobModel.findById(job._id))?.status, 'dead');
  });

  await t.test('provider outage retries exactly three times then remains visible as dead', async t => {
    const provider = await pushProvider.get();
    const send = t.mock.method(provider, 'sendPushNotificationsAsync', async () => { throw new Error('secret'); });
    await queueService.enqueuePushNotification(push);
    for (let n = 1; n <= 3; n++) {
      const job = await claim(JOB_TYPES.SEND_PUSH_NOTIFICATION);
      assert.equal(job.attempts, n);
      const error = await handleSendPushNotification(job, context).then(() => null, e => e);
      assert.equal(error?.message, 'Push provider unavailable');
      const status = await jobService.failJob(job._id, context.workerId, error);
      assert.equal(status, n < 3 ? 'pending' : 'dead');
      if (n < 3) await JobModel.updateOne({ _id: job._id }, { $set: { availableAt: new Date(0) } });
    }
    assert.equal(send.mock.callCount(), 3);
    assert.equal((await jobService.getMetrics())['notification-processing'].dead, 1);
  });

  await t.test('partial sends skip accepted tokens and track success and rejection receipts', async t => {
    const provider = await pushProvider.get();
    const calls: string[][] = [];
    t.mock.method(provider, 'sendPushNotificationsAsync', async (chunk: { to: string }[]) => {
      calls.push(chunk.map(message => message.to));
      return calls.length === 1
        ? [{ status: 'ok', id: 'aa' }, { status: 'error', details: { error: 'MessageRateExceeded' } }]
        : [{ status: 'ok', id: 'bb' }];
    });
    t.mock.method(provider, 'getPushNotificationReceiptsAsync', async () => ({
      aa: { status: 'ok' }, bb: { status: 'error', details: { error: 'DeviceNotRegistered' } },
    }));
    await queueService.enqueuePushNotification({ ...push, pushTokens: ['ExpoPushToken[a]', 'ExpoPushToken[b]'] });
    const first = await claim(JOB_TYPES.SEND_PUSH_NOTIFICATION);
    await assert.rejects(handleSendPushNotification(first, context), /ticket unavailable/);
    await jobService.failJob(first._id, context.workerId, 'temporary');
    await JobModel.updateOne({ _id: first._id }, { $set: { availableAt: new Date(0) } });
    const retry = await claim(JOB_TYPES.SEND_PUSH_NOTIFICATION);
    await handleSendPushNotification(retry, context);
    assert.deepEqual(calls.map(call => call.length), [2, 1]);
    assert.equal(calls[1][0], 'ExpoPushToken[b]');
    await jobService.completeJob(retry._id, context.workerId);
    const type = JOB_TYPES.CHECK_PUSH_RECEIPTS;
    assert.equal(await JobModel.countDocuments({ type, availableAt: { $gt: new Date() } }), 2);
    await JobModel.updateMany({ type }, { $set: { availableAt: new Date(0) } });
    for (let i = 0; i < 2; i++) {
      const job = await claim(type);
      const error = await handleCheckPushReceipts(job, context).then(() => null, e => e);
      if (error) {
        assert.ok(error instanceof PermanentJobError);
        assert.equal(await jobService.failJob(job._id, context.workerId, error), 'dead');
      } else await jobService.completeJob(job._id, context.workerId);
    }
    assert.equal(await JobModel.countDocuments({ type, status: 'completed', 'metadata.accepted': 1 }), 1);
    assert.equal(await JobModel.countDocuments({ type, status: 'dead', 'metadata.rejected': 1 }), 1);
    assert.equal(calls.length, 2);
  });

  await t.test('audience revoked before dispatch suppresses delivery', async t => {
    const provider = await pushProvider.get();
    const send = t.mock.method(provider, 'sendPushNotificationsAsync', async () => assert.fail('unexpected send'));
    const reader = await User.findOne({ username: 'worker_a' }).orFail();
    const sender = await User.findOne({ username: 'worker_b' }).orFail();
    await queueService.enqueuePushNotification({
      ...push, data: { recipientId: String(reader._id), senderId: String(sender._id), type: 'like_post' },
    });
    await User.updateOne({ _id: reader._id }, { $addToSet: { blockedUsers: sender._id } });
    const job = await claim(JOB_TYPES.SEND_PUSH_NOTIFICATION);
    await handleSendPushNotification(job, context);
    assert.equal((await JobModel.findById(job._id))?.metadata?.outcome, 'suppressed');
    assert.equal(send.mock.callCount(), 0);
    await jobService.completeJob(job._id, context.workerId);
  });

  await t.test('story mentions deliver only a current, eligible story ID and never its private text', async t => {
    const author = new Types.ObjectId(), viewer = new Types.ObjectId();
    await User.collection.insertMany([author, viewer].map((id, i) => ({
      _id: id, username: i ? 'storyreader' : 'storyauthor', email: id + '@example.test',
      isEmailVerified: true, blockedUsers: [], pushToken: 'ExpoPushToken[fixture]',
    })));
    const edge = { follower: viewer, following: author };
    await Follow.create(edge);
    const text = 'private-story-text @storyreader';
    const story = await Story.create({ user: author, type: 'text', text, mentions: [viewer], expiresAt: new Date(Date.now() + 60000) });
    const notify = t.mock.method(notificationService, 'createNotification');
    const enqueue = t.mock.method(queueService, 'enqueuePushNotification');
    await mentionService.createMentions({ sourceType: 'story', sourceId: story._id, actorId: author, text });
    const notification = await notify.mock.calls[0].result;
    assert.ok(notification);
    assert.ok(!JSON.stringify(notification).includes('private-story-text'));
    assert.ok(!JSON.stringify(notification).includes(String(story._id)));
    await enqueue.mock.calls[0].result;
    const provider = await pushProvider.get();
    const send = t.mock.method(provider, 'sendPushNotificationsAsync', async () => [{ status: 'ok', id: 'story-ticket' }]);
    const job = await claim(JOB_TYPES.SEND_PUSH_NOTIFICATION);
    assert.ok(!JSON.stringify(job.payload).includes('private-story-text'));
    const data = enqueue.mock.calls[0].arguments[0].data;
    assert.equal(data?.storyId, String(story._id));
    assert.equal(data?.recipientId, String(viewer));
    await handleSendPushNotification(job, context);
    assert.equal(send.mock.callCount(), 1);
    await jobService.completeJob(job._id, context.workerId);
    const suppressed = async () => {
      await queueService.enqueuePushNotification({ ...push, pushTokens: ['ExpoPushToken[fixture]'], data });
      const blocked = await claim(JOB_TYPES.SEND_PUSH_NOTIFICATION);
      await handleSendPushNotification(blocked, context);
      assert.equal((await JobModel.findById(blocked._id))?.metadata?.outcome, 'suppressed');
      await jobService.completeJob(blocked._id, context.workerId);
      assert.equal(send.mock.callCount(), 1);
    };
    await Follow.deleteOne(edge);
    await suppressed();
    await Follow.create(edge);
    await Story.updateOne({ _id: story._id }, { $set: { mentions: [] } });
    await suppressed();
    await Story.updateOne({ _id: story._id }, { $set: { mentions: [viewer], expiresAt: new Date(0) } });
    await suppressed();
  });

  await t.test('active, expired and removed worker heartbeats are distinguishable', async () => {
    assert.equal((await getWorkerHealth()).healthy, false);
    await reportWorkerHealth();
    assert.equal((await getWorkerHealth()).healthy, true);
    await mongoose.model('WorkerHeartbeat').updateMany({}, { $set: { heartbeatAt: new Date(0) } });
    assert.equal((await getWorkerHealth()).healthy, false);
    await removeWorkerHealth();
    assert.equal((await getWorkerHealth()).lastHeartbeatAt, null);
  });

  await t.test('lease loss during encode, restart, cancellation, deadline and invalid video', async t => {
    const type = JOB_TYPES.TRANSCODE_HLS;
    const source = 'https://fixture.invalid/original.mp4';
    const user = new Types.ObjectId();
    const prefixes: string[] = [];
    let mode = 'lose';
    const make = async () => {
      const post = await Post.create({
        user, mediaType: 'video', mediaUrl: source, mediaProcessingStatus: 'queued',
        media: [{ url: source, processingStatus: 'queued' }], processingDeadlineAt: new Date(Date.now() + 60_000),
      });
      await queueService.enqueueVideoProcessing({
        postId: String(post._id), userId: String(user), sourceKey: 'uploads/fixture/videos/input.mp4',
        contentType: 'video/mp4', isReel: true, originalName: 'input.mp4', sourceUrl: source,
      });
      return post._id;
    };
    const firstPost = await make();
    t.mock.method(storageService, 'createSignedReadUrl', async () => source);
    t.mock.method(hlsService, 'processToHls', async (_: string, prefix: string) => {
      prefixes.push(prefix);
      if (mode === 'lose') {
        await JobModel.updateOne({ type, status: 'processing' }, { $set: { lockExpiresAt: new Date(0) } });
      }
      if (mode === 'cancel') {
        await Post.updateOne({ mediaProcessingStatus: 'processing' }, { $set: { isDeleted: true } });
      }
      if (mode === 'invalid') throw new InvalidVideoError('over limit');
      return {
        playbackUrl: 'https://fixture.invalid/' + prefix + '/master.m3u8', playbackKey: prefix + '/master.m3u8',
        thumbnailUrl: null, duration: 3, previewUrl: null, variants: [],
      };
    });

    const old = await claim(type);
    await assert.rejects(handleTranscodeHls(old, context), LeaseLostError);
    assert.equal((await Post.findById(firstPost))?.mediaProcessingStatus, 'processing');
    const restart = await claim(type);
    mode = 'ready';
    await handleTranscodeHls(restart, context);
    await handleTranscodeHls(restart, context);
    await jobService.completeJob(restart._id, context.workerId);
    assert.equal(prefixes.length, 2);
    assert.notEqual(prefixes[0], prefixes[1]);
    const ready = await Post.findById(firstPost).select('+publicationNotifiedAt');
    assert.equal(ready?.mediaProcessingStatus, 'ready');
    assert.equal(ready?.playbackKey, prefixes[1] + '/master.m3u8');
    assert.ok(ready?.publicationNotifiedAt);
    assert.equal(await postRepository.markProcessing(String(firstPost), 'failed'), false);

    mode = 'cancel';
    const cancelled = await make();
    const cancelJob = await claim(type);
    await handleTranscodeHls(cancelJob, context);
    await jobService.completeJob(cancelJob._id, context.workerId);
    assert.equal(await Post.countDocuments({ _id: cancelled, playbackKey: { $type: 'string' } }), 0);

    mode = 'invalid';
    const bad = await make();
    const invalid = await claim(type);
    await assert.rejects(handleTranscodeHls(invalid, context), PermanentJobError);
    assert.equal((await Post.findById(bad))?.mediaProcessingStatus, 'failed');

    const expired = await make();
    await Post.updateOne({ _id: expired }, { $set: { processingDeadlineAt: new Date(0) } });
    assert.equal(await postRepository.expireVideoDeadlines(), 1);
    assert.equal((await Post.findById(expired))?.mediaProcessingStatus, 'failed');
    assert.equal(await Post.countDocuments({ publicationNotifiedAt: { $type: 'date' } }), 1);
  });

  await t.test('legacy recovery dry run and concurrent apply preserve soundtrack and ignore active work', async () => {
    const user = new Types.ObjectId();
    const sound = new Types.ObjectId();
    const audioUrl = 'https://fixture.invalid/music.mp3';
    await Sound.collection.insertOne({ _id: sound, audioUrl, source: 'licensed' });
    const media = [{ url: 'https://fixture.invalid/source.mp4', processingStatus: 'queued' as const }];
    const data = { user, media, mediaType: 'video' as const, storageKey: `uploads/${user}/videos/clip.mp4` };
    const orphan = await Post.create({
      ...data, sound, audioSettings: { originalAudioVolume: 0 }, mediaProcessingStatus: 'processing',
    });
    const active = await Post.create({ ...data, mediaProcessingStatus: 'queued' });
    await queueService.enqueueVideoProcessing({
      postId: String(active._id), userId: String(user), sourceKey: data.storageKey,
      contentType: 'video/mp4', isReel: true, originalName: '', sourceUrl: media[0].url,
    });
    await Post.create({ ...data, mediaProcessingStatus: 'queued', sound: new Types.ObjectId() });
    const before = await JobModel.countDocuments();
    const dryRun = await recoverStrandedVideos();
    assert.deepEqual(dryRun.actions.map(r => r.action), ['would-requeue', 'existing-job', 'missing-sound']);
    assert.equal(await JobModel.countDocuments(), before);
    assert.equal((await Post.findById(orphan._id))?.mediaProcessingStatus, 'processing');
    const results = await Promise.all([recoverStrandedVideos({ apply: true }), recoverStrandedVideos({ apply: true })]);
    assert.equal(results.flatMap(r => r.actions).filter(row => row.action === 'requeued').length, 1);
    await recoverStrandedVideos({ apply: true });
    assert.equal(await JobModel.countDocuments(), before + 1);
    assert.equal(await JobModel.countDocuments({
      'payload.postId': String(orphan._id), 'payload.soundUrl': audioUrl, 'payload.originalAudioVolume': 0,
    }), 1);
    const recovered = await Post.findById(orphan._id);
    assert.equal(recovered?.mediaProcessingStatus, 'queued');
    assert.ok(recovered?.processingDeadlineAt);
  });
});
