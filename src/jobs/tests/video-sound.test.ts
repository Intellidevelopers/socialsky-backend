import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose, { Types } from 'mongoose';
import Post from '../../modules/posts/posts.schema';
import { Sound } from '../../modules/sounds/sound.schema';
import { queueService } from '../../shared/queues/queue.service';
import { hlsService, HlsProcessingOptions, InvalidVideoError } from '../../shared/services/hls.service';
import { storageService } from '../../shared/services/storage.service';
import { handleTranscodeHls } from '../handlers/media.handlers';
import { JOB_TYPES } from '../constants/job-types';
import { JobModel } from '../models/job.model';
import { PermanentJobError } from '../services/job.retry.service';
import { jobService } from '../services/job.service';
import { recoveryPayload, recoverStrandedVideos } from '../services/video-recovery.service';
import { checkVideoSound } from '../services/video-sound.service';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('sound eligibility on a disposable replica', {
  skip: !uri && !process.env.CI && 'Requires a disposable local replica set',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  const dbName = 'test_video_sound_' + new Types.ObjectId();
  await mongoose.connect(uri, { dbName });
  t.after(async () => {
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Promise.all([Post.init(), Sound.init(), JobModel.init()]);
  const user = new Types.ObjectId();
  const audioUrl = 'https://fixture.invalid/music.mp3';
  const sourceUrl = 'https://fixture.invalid/source.mp4';
  const sourceKey = 'uploads/' + user + '/source/clip.mp4';
  const type = JOB_TYPES.TRANSCODE_HLS;
  const context = { workerId: 'sound-check', heartbeat: async () => {} };
  let duringEncode = async () => {};
  let beforeUpload = false;
  let uploads = 0;
  t.mock.method(storageService, 'createSignedReadUrl', async () => sourceUrl);
  const render = t.mock.method(hlsService, 'processToHls', async (_: string, __: string, options: HlsProcessingOptions = {}) => {
    await duringEncode();
    if (beforeUpload) await options.publicCacheEligible?.();
    uploads++;
    return {
      playbackUrl: 'https://fixture.invalid/master.m3u8', playbackKey: 'fixture/master.m3u8',
      originalSoundUrl: options.soundUrl ? undefined : 'https://fixture.invalid/original.m4a',
      thumbnailUrl: null, duration: 3, previewUrl: null, variants: [],
    };
  });
  const create = async (source: 'upload' | 'licensed' | 'test' = 'licensed', owner = user) => {
    const sound = await Sound.create({ title: 'fixture', artist: 'fixture', audioUrl, source, owner });
    const post = await Post.create({
      user, sound: sound._id, mediaType: 'video', storageKey: sourceKey,
      media: [{ url: sourceUrl, processingStatus: 'queued' }], mediaProcessingStatus: 'queued',
    });
    const enqueue = async (legacy = false) => queueService.enqueueVideoProcessing({
      postId: String(post._id), userId: String(user), sourceKey, sourceUrl, soundUrl: audioUrl,
      ...(!legacy && { soundId: String(sound._id) }), contentType: 'video/mp4', isReel: true, originalName: 'clip.mp4',
    });
    return { sound, post, enqueue };
  };

  async function dispatch() {
    const job = await jobService.claimNextJob({ workerId: context.workerId, leaseMs: 60000, types: [type] });
    assert.ok(job);
    try {
      await handleTranscodeHls(job.toObject(), context);
      await jobService.completeJob(job._id, context.workerId);
    } catch (error) {
      assert.ok(error instanceof PermanentJobError);
      assert.equal(await jobService.failJob(job._id, context.workerId, error), 'dead');
    } finally {
      duringEncode = async () => {};
      beforeUpload = false;
    }
  }

  await t.test('a deleted sound, changed file or revoked owner must never start encoding', async () => {
    const before = render.mock.callCount();
    const observed: string[] = [];
    for (const change of ['deleted', 'file', 'owner', 'test', 'replacement']) {
      const { sound, enqueue, post } = await create();
      await enqueue(change === 'deleted');
      if (change === 'deleted') await Sound.deleteOne({ _id: sound._id });
      if (change === 'file') await Sound.updateOne({ _id: sound._id }, { audioUrl: audioUrl + '?changed' });
      if (change === 'owner') await Sound.updateOne({ _id: sound._id }, { source: 'upload', owner: new Types.ObjectId() });
      if (change === 'test') await Sound.updateOne({ _id: sound._id }, { source: 'test' });
      if (change === 'replacement') {
        const other = await Sound.create({ title: 'other', artist: 'fixture', audioUrl, source: 'licensed' });
        await Post.updateOne({ _id: post._id }, { sound: other._id });
      }
      await dispatch();
      observed.push(String((await Post.findById(post._id))?.mediaProcessingStatus));
    }
    t.diagnostic(JSON.stringify({ encodes: render.mock.callCount() - before, observed }));
    assert.equal(render.mock.callCount(), before);
    assert.deepEqual(observed, Array(5).fill('failed'));
  });

  await t.test('a soundtrack-free video gets exactly one linked original on publication', async () => {
    const post = await Post.create({ user, mediaType: 'video', storageKey: sourceKey,
      media: [{ url: sourceUrl, processingStatus: 'queued' }], mediaProcessingStatus: 'queued' });
    await queueService.enqueueVideoProcessing({ postId: String(post._id), userId: String(user),
      sourceKey, sourceUrl, soundId: null, contentType: 'video/mp4', isReel: true, originalName: 'clip.mp4' });
    await dispatch();
    const result = await Post.findById(post._id);
    assert.equal(result?.mediaProcessingStatus, 'ready');
    assert.ok(result?.sound);
    assert.equal(await Sound.countDocuments({ owner: user, originalPost: post._id }), 1);
  });

  await t.test('licensed and owner-uploaded sounds still publish, including older jobs', async () => {
    for (const source of ['licensed', 'upload'] as const) {
      const { post, enqueue } = await create(source);
      await enqueue(source === 'upload');
      await dispatch();
      assert.equal((await Post.findById(post._id))?.mediaProcessingStatus, 'ready');
    }
  });

  await t.test('a change while encoding cannot commit ready or publication notifications', async () => {
    const { post, sound, enqueue } = await create();
    await enqueue();
    duringEncode = async () => { await Sound.deleteOne({ _id: sound._id }); };
    await dispatch();
    const current = await Post.findById(post._id).select('+publicationNotifiedAt');
    assert.equal(current?.mediaProcessingStatus, 'failed');
    assert.ok(!current?.publicationNotifiedAt && !current?.playbackKey);
  });

  await t.test('a revoked track also stops object uploads before the first upload', async () => {
    const { post, sound, enqueue } = await create();
    const before = uploads;
    await enqueue();
    beforeUpload = true;
    duringEncode = async () => { await Sound.updateOne({ _id: sound._id }, { source: 'test' }); };
    await dispatch();
    assert.equal(uploads, before);
    assert.equal((await Post.findById(post._id))?.mediaProcessingStatus, 'failed');
  });

  await t.test('recovery filters unavailable sounds and checks rights again when claimed', async () => {
    const before = render.mock.callCount();
    await create('upload', new Types.ObjectId());
    await create('test');
    const { post, sound } = await create('upload');
    const result = await recoverStrandedVideos({ apply: true });
    assert.equal(result.actions.filter(row => row.action === 'requeued').length, 1);
    assert.equal(await JobModel.countDocuments({ type, status: 'pending', 'payload.soundId': String(sound._id) }), 1);
    await Sound.updateOne({ _id: sound._id }, { owner: new Types.ObjectId() });
    await dispatch();
    assert.equal((await Post.findById(post._id))?.mediaProcessingStatus, 'failed');
    assert.equal(render.mock.callCount(), before);
  });

  await t.test('startup recovery cannot treat a missing populated sound as original audio', async () => {
    const { post, sound } = await create();
    await Sound.deleteOne({ _id: sound._id });
    const populated = await Post.findById(post._id).orFail();
    assert.equal(populated.sound, null);
    await assert.rejects(checkVideoSound(recoveryPayload(populated)), InvalidVideoError);
  });
});
