import test from 'node:test';
import assert from 'node:assert/strict';
import { initSocket } from '../config/socket';
import { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import app from '../app';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';
import { Follow } from '../modules/follow/follow.schema';
import { Message, Chat } from '../modules/chat/chat.schema';
import { postRepository } from '../modules/posts/posts.repository';
import Post from '../modules/posts/posts.schema';
import { JobModel } from '../jobs/models/job.model';
import { storageService } from '../shared/services/storage.service';
import { Sound } from '../modules/sounds/sound.schema';
import { validVideoEdit } from '../modules/posts/video-edit';
import logger from '../shared/logger';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;

test('source coordinates require a positive span <= 40 s and a cover inside the selection', () => {
  for (const seconds of [39, 40, 41]) {
    assert.equal(validVideoEdit({ startMs: 10000, endMs: 10000 + seconds * 1000, coverMs: 11000 }), seconds <= 40);
  }
  for (const coverMs of [-1, 2000, 1000.5, null, 999]) {
    assert.equal(validVideoEdit({ startMs: 1000, endMs: 2000, coverMs }), false);
  }
  assert.equal(validVideoEdit({ startMs: 600000, endMs: 600001, coverMs: 600000 }), false);
});

test('creator library, audience and recovery', {
  skip: !uri && !process.env.CI && 'Requires a disposable local replica set',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  logger.silent = true;
  const dbName = 'test_creator_' + new Types.ObjectId();
  await mongoose.connect(uri, { dbName });
  const servers = [app.listen(0, '127.0.0.1'), app.listen(0, '127.0.0.1')];
  const socket = await initSocket(servers[0]);
  t.after(async () => {
    await socket.close();
    for (const server of servers) { server.closeAllConnections(); server.close(); }
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Promise.all([Post.init(), User.init(), Follow.init(), JobModel.init(), Chat.init(), Message.init()]);
  const bases = servers.map(server => 'http://127.0.0.1:' + (server.address() as AddressInfo).port);

  const ids = [new Types.ObjectId(), new Types.ObjectId(), new Types.ObjectId()];
  const [owner, viewer] = ids;
  const tokens = ids.map(id => jwt.sign({ id: String(id), sid: String(id), tokenVersion: 1 },
    env.JWT.SECRET, { expiresIn: '5m' }));
  await User.collection.insertMany(ids.map(id => ({
    _id: id, username: 'test_' + id, email: id + '@example.test', isEmailVerified: true,
    tokenVersion: 1, devices: [{ _id: id, isActivated: true }], blockedUsers: [],
  })));
  const request = (url: string, actor = 0, init: RequestInit = {}, server = 0) =>
    fetch(bases[server] + '/api/v1/posts' + url, { ...init, headers: {
      Authorization: 'Bearer ' + tokens[actor], ...init.headers,
    }, signal: AbortSignal.timeout(10000) });

  const data = async (path: string, actor = 0) => {
    const response = await request(path, actor);
    const result = await response.json() as any;
    assert.equal(response.status, 200, JSON.stringify(result).slice(0, 120));
    return result.data;
  };
  const [third] = ids.slice(2);
  await t.test('cursor over deleted, private and newly blocked posts', async () => {
    const saved = Array.from({ length: 58 }, (_, n) => ({
      _id: new Types.ObjectId(), user: n >= 30 && n < 55 ? third : owner, text: 'saved ' + n,
      mediaType: 'text' as const, visibility: n === 25 ? 'private' as const : 'public' as const,
      isDeleted: false, bookmarks: [viewer],
    }));
    await Post.collection.insertMany(saved);
    const first = await data('/bookmarked?limit=3', 1);
    assert.deepEqual(first.posts.map((row: any) => row.text), ['saved 57', 'saved 56', 'saved 55']);
    await User.updateOne({ _id: viewer }, { $addToSet: { blockedUsers: third } });
    await Post.updateMany({ _id: { $in: [saved[55]._id, saved[29]._id] } }, { isDeleted: true });
    const second = await data('/bookmarked?limit=3&cursor=' + first.nextCursor, 1);
    assert.deepEqual(second.posts.map((row: any) => row.text), ['saved 28', 'saved 27', 'saved 26']);
    assert.equal(second.posts[0].bookmarks, undefined);
    assert.equal(second.posts[0].isBookmarked, true);
    const last = await data('/bookmarked?limit=50&cursor=' + second.nextCursor, 1);
    assert.equal(last.posts.length, 25);
    assert.equal(last.nextCursor, null);
    assert.equal((await data('/bookmarked', 0)).posts.length, 0);
    assert.equal((await request('/bookmarked?cursor=invalid')).status, 400);
    t.diagnostic('31 unique eligible results, including 3/3 on the page after block and deletion');
  });

  const [licensed, original, fixture] = await Sound.insertMany(['licensed', 'upload', 'test'].map(source => ({
    title: source, artist: 'musician', source, audioUrl: 'https://media.invalid/beat.mp3', duration: 3,
    owner, license: 'test license', metadata: { storageKey: 'hidden' },
  })));
  const track = (id: unknown) => '/../sounds/' + id;
  await t.test('unpublished sounds remain private and published originals respect live reuse settings', async () => {
    assert.equal((await data('/../sounds/trending', 1)).sounds.length, 1);
    assert.equal((await data('/../sounds/', 0)).sounds.length, 2);
    assert.equal((await data(track(original._id))).sound.metadata, undefined);
    assert.equal((await request(track(original._id), 1)).status, 404);
    assert.equal((await request(track(original._id) + '/posts', 1)).status, 404);
    assert.equal((await request(track(fixture._id))).status, 404);
    const source = await Post.create({ user: owner, sound: original._id, mediaType: 'video',
      mediaProcessingStatus: 'ready', visibility: 'public', playbackUrl: 'https://media.invalid/public.m3u8' });
    assert.equal((await data(track(original._id), 1)).sound.title, 'upload');
    assert.equal((await data(track(original._id) + '/posts', 1)).posts.length, 1);
    await User.updateOne({ _id: owner }, { 'privacy.reuse': false });
    assert.equal((await request(track(original._id), 1)).status, 404);
    await User.updateOne({ _id: owner }, { 'privacy.reuse': true });
    await Post.deleteOne({ _id: source._id });
    assert.equal((await request(track(original._id), 1)).status, 404);
    for (const [user, visibility] of [[owner, 'public'], [owner, 'private'], [third, 'public']] as const) {
      await Post.create({ user, sound: licensed._id, mediaType: 'video', mediaProcessingStatus: 'ready', visibility,
        playbackUrl: 'https://media.invalid/public.m3u8', text: 'with music' });
    }
    assert.equal((await data(track(licensed._id) + '/posts', 1)).posts.length, 1);
  });
  await t.test('publish and concurrent retry retain the exact edit and audience on one owner post', async () => {
    storageService.promoteUpload = async (_key, _type, _content, key) => ({ key, url: 'https://media.invalid/source' } as any);
    const videoEdit = { startMs: 1200, endMs: 2950, coverMs: 2400 };
    const audioSettings = { originalAudioVolume: 0.25, soundVolume: 0.5 };
    const submit = (soundId: unknown, edit = videoEdit) => request('/uploads/complete', 0, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaType: 'video', storageKey: 'uploads/' + owner + '/videos/clip.mp4', fileName: 'clip.mp4',
        contentType: 'video/mp4', videoEdit: edit, audioSettings, isReel: false, visibility: 'private', allowComments: false, soundId }),
    });
    assert.equal((await submit(licensed._id, { ...videoEdit, coverMs: 2950 })).status, 400);
    assert.equal((await submit(fixture._id)).status, 400);
    const response = await submit(licensed._id);
    const result = await response.json() as any;
    assert.ok(response.ok, JSON.stringify(result).slice(0, 300));
    const postId = result.data.post._id;
    const path = '/' + postId + '/retry';
    const retry = (actor = 0, server = 0) => request(path, actor, { method: 'POST' }, server);
    const query = { 'payload.postId': postId };
    assert.equal(await JobModel.countDocuments(query), 1);
    await Post.updateOne({ _id: postId }, { $set: { mediaProcessingStatus: 'failed' } });
    const history = await data('/me/publications?limit=1');
    assert.equal(history.items[0].postId, postId);
    assert.equal(history.items[0].canRetry, true);
    assert.ok(history.nextCursor);
    assert.equal(history.items[0].storageKey, undefined);
    assert.equal((await data('/me/publications', 1)).items.length, 0);
    assert.equal((await retry(1)).status, 404);
    const attempts = await Promise.all([retry(), retry(0, 1)]);
    for (const attempt of attempts) assert.equal(attempt.status, 200, await attempt.text());
    const jobs = await JobModel.find(query).lean();
    assert.equal(jobs.length, 2);
    for (const { payload } of jobs as any[]) {
      assert.equal(payload.soundId, String(licensed._id));
      assert.deepEqual(payload.videoEdit, videoEdit);
      assert.equal(payload.soundVolume, 0.5);
      assert.equal(payload.originalAudioVolume, 0.25);
    }
    const row = await Post.findById(postId).lean();
    assert.equal(row?.visibility, 'private');
    assert.equal(row?.isReel, false);
    assert.equal(row?.allowComments, false);
    assert.equal(row?.mediaRetryCount, 1);
    assert.equal((await request('/' + postId, 1)).status, 404);
    assert.equal(await postRepository.markProcessing(postId, 'processing', undefined, 0), false);
    assert.equal(await postRepository.markProcessing(postId, 'processing', undefined, 1), true);
    await postRepository.applyVideoProcessingResult(postId, {
      playbackUrl: 'https://media.invalid/hls/master.m3u8', playbackKey: 'hls/master.m3u8',
      thumbnailUrl: 'https://media.invalid/large.webp', duration: 1.75, variants: [], previewUrl: null,
    }, undefined, 1);
    const recovered = (await data('/me/publications?limit=1')).items[0];
    assert.equal(recovered.thumbnail, 'https://media.invalid/small.webp');
    assert.equal(recovered.fallbackThumbnail, 'https://media.invalid/large.webp');
    assert.equal(recovered.retried, true);
    assert.equal(recovered.status, 'ready');
    assert.equal(recovered.duration, 1.75);
    assert.equal(recovered.canRetry, false);
    assert.equal((await request('/' + postId, 1)).status, 404);
    assert.equal((await request('/' + postId)).status, 200);
    assert.equal((await retry()).status, 200);
    t.diagnostic('Owner status failed -> queued -> ready, 1/1 recovered, 0 stale claims, 0 peer reads');
    // A terminal failure after the manual attempt cannot create an unlimited loop.
    await Post.updateOne({ _id: postId }, { $set: { mediaProcessingStatus: 'failed' } });
    assert.equal((await retry()).status, 409);
    assert.equal(await JobModel.countDocuments(query), 2);
  });
});
