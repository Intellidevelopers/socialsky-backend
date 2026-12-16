import { inspectCatalog } from '../config/index-catalog';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fork, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { initSocket } from '../config/socket';
import { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import app from '../app';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';
import { Follow } from '../modules/follow/follow.schema';
import { Message, Chat } from '../modules/chat/chat.schema';
import { chatService } from '../modules/chat/chat.service';
import Post from '../modules/posts/posts.schema';
import { notifyPublication } from '../modules/posts/publication';
import { JobModel } from '../jobs/models/job.model';
import { reportWorkerHealth, removeWorkerHealth } from '../jobs/services/worker-health.service';
import { filterVisiblePosts, visiblePostIds } from '../shared/services/audience.service';
import { storageService } from '../shared/services/storage.service';
import { queueService } from '../shared/queues/queue.service';
import { validateMedia, VIDEO_BYTES, IMAGE_BYTES } from '../shared/services/media-ingress';
import logger from '../shared/logger';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
const mp4 = Buffer.from('000000186674797069736f6d00000200', 'hex');
const jpg = Buffer.from('ffd8ffe000104a464946', 'hex');

test('exact file limits, over-limit, corrupt and mismatched types', () => {
  validateMedia('video', 'video/mp4', VIDEO_BYTES, mp4);
  validateMedia('image', 'image/jpeg', IMAGE_BYTES, jpg);
  for (const size of [0, -1, NaN, Infinity, VIDEO_BYTES + 1]) {
    assert.throws(() => validateMedia('video', 'video/mp4', size, mp4));
  }
  assert.throws(() => validateMedia('image', 'image/jpeg', IMAGE_BYTES + 1, jpg));
  assert.throws(() => validateMedia('image', 'image/jpeg', 24, mp4));
  assert.throws(() => validateMedia('video', 'video/mp4', 24, jpg));
  assert.throws(() => validateMedia('image', 'video/mp4', 24, mp4));
});

test('indexed publication, viewer policy and operations', {
  skip: !uri && !process.env.CI && 'Requires a disposable local replica set',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  logger.silent = true;
  const dbName = 'test_publication_' + new Types.ObjectId();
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
  await t.test('additive catalog is idempotent and verifies actual Mongo indexes', async () => {
    const db = mongoose.connection.db!;
    await Promise.all(mongoose.modelNames().map(name => mongoose.model(name).init()));
    const check = await inspectCatalog(db);
    assert.deepEqual(check.conflicts, []);
    assert.deepEqual(check.missing, []);
    assert.equal(check.transactional, true);
    const scratch = mongoose.connection.getClient().db(dbName + '_catalog');
    try {
      assert.equal((await inspectCatalog(scratch)).missing.length, check.required);
      assert.equal((await inspectCatalog(scratch, true)).created, check.required);
      assert.equal((await inspectCatalog(scratch, true)).created, 0);
      await scratch.collection('posts').insertMany([{ user: 'old' }, { user: 'old' }]);
      assert.equal(await scratch.collection('posts').countDocuments(), 2);
    } finally { await scratch.dropDatabase(); }
  });
  const replica = fork(require.resolve('./second-api'), [], {
    env: { ...process.env, TEST_DB_NAME: dbName, JWT_SECRET: env.JWT.SECRET },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  t.after(async () => {
    if (replica.connected) replica.disconnect();
    if (replica.exitCode === null) await once(replica, 'exit');
  });
  const [secondOrigin] = await once(replica, 'message', { signal: AbortSignal.timeout(30000) });
  const bases = servers.map(server => 'http://127.0.0.1:' + (server.address() as AddressInfo).port);
  bases.push(secondOrigin);
  const ids = [new Types.ObjectId(), new Types.ObjectId(), new Types.ObjectId()];
  const [owner, viewer, other] = ids;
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
  const create = async (key: string, volumes = '{"soundVolume":0.25,"originalAudioVolume":0}', bytes = mp4, server = 0) => {
    const form = new FormData();
    form.append('mediaType', 'video');
    form.append('audioSettings', volumes);
    form.append('files', new Blob([new Uint8Array(bytes)], { type: 'video/mp4' }), 'sample.mp4');
    return request('', 0, { method: 'POST', body: form, headers: { 'Idempotency-Key': key } }, server);
  };
  let uploads = 0;
  const paths: string[] = [];
  storageService.uploadFile = async (key, file) => {
    assert.equal(file.buffer, undefined);
    assert.ok(existsSync(file.path));
    paths.push(file.path);
    uploads++;
    return { key, url: 'https://media.invalid/' + key, cacheControl: 'private,no-store' };
  };

  await t.test('20 simultaneous retries + lost acknowledgement persist one intent and one job', async () => {
    const start = performance.now();
    const replies = await Promise.all(Array.from({ length: 20 }, (_, i) => create('repeat-video', undefined, mp4, i % 2)));
    replies.push(await create('repeat-video'));
    const submitted = new Set<string>();
    for (const reply of replies) {
      const raw = await reply.text();
      assert.equal(reply.status, 201, raw);
      const post = JSON.parse(raw).data.post;
      submitted.add(post._id);
      assert.equal(post.mediaProcessingStatus, 'queued');
      assert.equal(post.mediaAsset.playbackUrl, null);
      assert.ok(!raw.includes('media.invalid'));
    }
    assert.equal(submitted.size, 1);
    assert.equal(uploads, 1);
    assert.equal(await Post.countDocuments(), 1);
    assert.equal(await JobModel.countDocuments(), 1);
    const job = await JobModel.findOne().lean();
    assert.equal((job?.payload as any).soundVolume, 0.25);
    assert.equal((job?.payload as any).originalAudioVolume, 0);
    const [id] = [...submitted];
    assert.equal((await request('/' + id + '/status', 1)).status, 404);
    assert.equal((await request('/' + id + '/status')).status, 200);
    assert.equal((await request('/' + id, 1)).status, 404);
    assert.equal((await create('repeat-video', '{"soundVolume":1}')).status, 409);
    assert.equal((await create('bad-audio', '{"soundVolume":2}')).status, 400);
    assert.equal((await create('bad-mime', undefined, jpg)).status, 400);
    assert.equal((await request('/' + id, 0, { method: 'DELETE' })).status, 200);
    assert.equal((await create('repeat-video')).status, 409);
    assert.equal((await request('/' + id + '/status')).status, 404);
    console.log('20 concurrent + 1 replay = 1 upload, 1 post, 1 job. Scenario ms', Math.round(performance.now() - start));
    assert.ok(!paths.some(path => existsSync(path)));
  });

  await t.test('two independent API processes commit a single text post and notification', async () => {
    const send = (instance: number) => request('', 0, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'cross-process', 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaType: 'text', text: 'durable text', visibility: 'public' }),
    }, instance);
    await Follow.create({ follower: other, following: owner });
    const replies = await Promise.all(Array.from({ length: 20 }, (_, index) => send(index % 2 ? 2 : 0)));
    const submitted = new Set<string>();
    for (const response of replies) {
      const result = await response.json() as any;
      assert.equal(response.status, 201, JSON.stringify(result.error));
      submitted.add(result.data.post._id);
    }
    assert.equal(submitted.size, 1);
    assert.equal(await Post.countDocuments({ submissionKey: 'cross-process' }), 1);
    const Notification = mongoose.model('Notification');
    const filter = { recipient: other, post: [...submitted][0] };
    for (let i = 0; i < 60 && !(await Notification.exists(filter)); i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(await Notification.countDocuments(filter), 1);
    await Follow.deleteOne({ follower: other, following: owner });
  });

  await t.test('queue failure rolls back the post, and an overdue job returns failure', async () => {
    const enqueue = queueService.enqueueVideoProcessing;
    queueService.enqueueVideoProcessing = async () => { throw Error('fixture outage'); };
    try { assert.ok((await create('rollback-video')).status >= 500); }
    finally { queueService.enqueueVideoProcessing = enqueue; }
    assert.equal(await Post.countDocuments({ submissionKey: 'rollback-video' }), 0);
    const response = await create('rollback-video');
    assert.equal(response.status, 201);
    const post = (await response.json() as any).data.post;
    await Post.updateOne({ _id: post._id }, { processingDeadlineAt: new Date(0) });
    const status = await request('/' + post._id + '/status');
    assert.equal((await status.json() as any).data.status, 'failed');
    const cancel = (actor: number) => request('/' + post._id + '/upload', actor, { method: 'DELETE' }).then(response => response.json() as any);
    assert.equal((await cancel(1)).data.cancelled, false);
    assert.equal((await cancel(0)).data.cancelled, true);
    const repeated = await cancel(0);
    assert.equal(repeated.data.cancelled, false);
    assert.equal(repeated.data.alreadyCancelled, true);
    assert.equal((await cancel(1)).data.alreadyCancelled, false);
  });

  await t.test('current visibility wins over old pages, blocks work both ways and revoked posts cannot be liked', async () => {
    const rows = await Post.insertMany(['public', 'friends', 'private'].map(visibility => ({
      user: owner, visibility, mediaType: 'text', text: 'visible to the intended audience', mediaProcessingStatus: 'ready',
    })));
    const all = rows.map(row => String(row._id));
    const check = async (v: string | undefined, expected: number[]) => {
      const result = await visiblePostIds(v, all);
      assert.deepEqual([...result].sort(), expected.map(i => all[i]).sort());
      assert.equal((await filterVisiblePosts(v, rows)).length, expected.length);
    };
    await check(undefined, [0]);
    await check(String(owner), [0, 1, 2]);
    await check(String(viewer), [0]);
    await Follow.create({ follower: viewer, following: owner });
    await check(String(viewer), [0, 1]);
    await User.updateOne({ _id: owner }, { 'privacy.privateAccount': true });
    await check(String(other), []);
    await check(String(viewer), [0, 1]);
    const detail = '/' + all[0];
    assert.equal((await request(detail, 1)).status, 200);
    const ready = await request(detail + '/upload', 0, { method: 'DELETE' });
    assert.equal((await ready.json() as any).data.cancelled, false);
    assert.equal((await request(detail, 1, {}, 2)).status, 200);
    await User.updateOne({ _id: owner }, { blockedUsers: [viewer] });
    assert.equal((await request(detail, 1, {}, 2)).status, 404);
    await check(String(viewer), []);
    assert.equal((await request(detail, 1, {}, 1)).status, 404);
    assert.equal((await request(detail + '/like', 1, { method: 'POST' }, 1)).status, 404);
    assert.equal((await Post.findById(all[0]))?.likes.length, 0);
    await User.updateOne({ _id: owner }, { blockedUsers: [], 'privacy.privateAccount': false });
    await User.updateOne({ _id: viewer }, { blockedUsers: [owner] });
    await check(String(viewer), []);
    await User.updateOne({ _id: viewer }, { blockedUsers: [] });
    await Promise.all(Array.from({ length: 20 }, () => notifyPublication(all[2])));
    assert.ok((await Post.findById(all[2]).select('+publicationNotifiedAt'))?.publicationNotifiedAt);
  });

  await t.test('a nonparticipant cannot get, send, react or mark a message read', async () => {
    const chat = await Chat.create({ participants: [owner, viewer] });
    const msg = await Message.create({ sender: owner, chat: chat._id, text: 'private' });
    const id = String(chat._id);
    await assert.rejects(chatService.getMessages(id, other, {}), /unavailable/);
    await assert.rejects(chatService.sendMessage(other, { chatId: id, text: 'blocked' }), /unavailable/);
    await assert.rejects(chatService.markMessageAsSeen(String(msg._id), other), /unavailable/);
    await assert.rejects(chatService.reactToMessage(String(msg._id), other, '👍'), /unavailable/);
    await User.updateOne({ _id: viewer }, { 'privacy.readReceipts': false });
    await chatService.getMessages(id, viewer, {});
    assert.equal((await Message.findById(msg._id))?.seenAt ?? null, null);
    await User.updateOne({ _id: owner }, { blockedUsers: [viewer] });
    await assert.rejects(chatService.getMessages(id, viewer, {}), /unavailable/);
  });

  await t.test('authenticated failure smoke finishes with unavailable storage and a real reconnect', async () => {
    const fixture = await Post.create({ user: owner, mediaType: 'text', text: 'fixture', mediaProcessingStatus: 'ready' });
    // The test cluster has no background worker. Retain one terminal job to
    // exercise both outage signals using the database-backed metrics route.
    await JobModel.updateOne({ queue: 'video-processing' }, { status: 'dead', failedAt: new Date() });
    const vars = {
      ...process.env, BASE_URL: bases[0], AUTH_TOKEN: tokens[0], POST_ID: String(fixture._id),
      METRICS_TOKEN: randomBytes(32).toString('hex'), EXPECT_STORAGE_OUTAGE: 'true',
      EXPECT_QUEUE_OUTAGE: 'true', EXPECT_TRANSCODE_FAILURE: 'true', SMOKE_TIMEOUT_MS: '3000',
    };
    process.env.METRICS_TOKEN = vars.METRICS_TOKEN;
    const { stdout } = await promisify(execFile)(process.execPath, ['scripts/failure-smoke.js'], {
      env: vars, timeout: 20000,
    }).catch((error: any) => { throw new Error(error.stdout || 'smoke did not finish'); });
    const report = JSON.parse(stdout);
    assert.deepEqual(report.summary, { passed: 7, failed: 0, skipped: 0 });
    console.log('authenticated smoke', report.summary);
  });

  await t.test('metrics require a token, observe a separate worker and issue one queue aggregation', async () => {
    const target = bases[0] + '/metrics';
    assert.equal((await fetch(target)).status, 401);
    process.env.METRICS_TOKEN = randomBytes(32).toString('hex');
    const headers = { Authorization: 'Bearer ' + process.env.METRICS_TOKEN };
    await reportWorkerHealth();
    let queries = 0;
    mongoose.set('debug', (collection: string) => { if (collection === JobModel.collection.name) queries++; });
    const output = await (await fetch(target, { headers })).text();
    mongoose.set('debug', false);
    assert.match(output, /socialsky_queue_jobs\{queue="video-processing",state="dead"\} 1/);
    assert.match(output, /socialsky_service_up\{service="worker"\} 1/);
    assert.equal(queries, 1);
    await removeWorkerHealth();
    assert.match(await (await fetch(target, { headers })).text(), /socialsky_service_up\{service="worker"\} 0/);
  });
});
