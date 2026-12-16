import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import app from '../app';
import { getHomeMetrics, recordHomePage } from '../modules/ranking/home.metrics';
import { getOperationsMetricsSnapshot } from '../shared/metrics/operations.metrics';
import { renderPrometheusMetrics } from '../shared/metrics/prometheus-exporter';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';
import { Follow } from '../modules/follow/follow.schema';
import Post from '../modules/posts/posts.schema';
import { TokenBlacklistService } from '../shared/services/token-blacklist.service';
import logger from '../shared/logger';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('Home aliases verify once per request, reject revoked sessions and expose bounded first-page totals', {
  skip: !uri && !process.env.CI && 'Requires a disposable local replica',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  const initial = env.RANKING_PUBLIC_RESERVE;
  env.RANKING_PUBLIC_RESERVE = false;
  logger.silent = true;
  const dbName = 'test_rank_gate_' + new Types.ObjectId();
  await mongoose.connect(uri, { dbName });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    env.RANKING_PUBLIC_RESERVE = initial;
    mongoose.set('debug', false);
    server.closeAllConnections();
    server.close();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/v1';
  const viewer = new Types.ObjectId();
  const creator = new Types.ObjectId();
  await User.collection.insertMany([viewer, creator].map(id => ({
    _id: id, username: 'author' + id, email: id + '@example.test', isEmailVerified: true, blockedUsers: [],
    tokenVersion: 1, devices: [{ _id: id, isActivated: true }],
  })));
  const post = (i: number) => ({
    _id: new Types.ObjectId(), user: creator, mediaType: 'video' as const, visibility: 'public' as const,
    mediaProcessingStatus: 'ready' as const, isDeleted: false, views: i, createdAt: new Date(Date.now() - i * 60000),
    text: 'fixture-' + i, playbackUrl: 'https://example.test/p/' + i + '.mp4',
  });
  await Post.collection.insertMany([0,1,2].map(post));
  const token = jwt.sign({ id: viewer, sid: viewer, tokenVersion: 1 }, env.JWT.SECRET, { expiresIn: '5m' });
  const verify = t.mock.method(TokenBlacklistService, 'has');
  let reads = 0;
  mongoose.set('debug', (_: string, op: string) => {
    if (op === 'find' || op === 'findOne' || op === 'aggregate') reads++;
  });
  const get = async (path: string) => {
    const start = reads;
    const checks = verify.mock.callCount();
    const response = await fetch(base + path, { headers: { Authorization: 'Bearer ' + token } });
    const raw = await response.text();
    const bytes = Buffer.byteLength(raw);
    assert.equal(bytes, Number(response.headers.get('content-length')));
    return { status: response.status, data: JSON.parse(raw).data, reads: reads - start, bytes, checks: verify.mock.callCount() - checks };
  };
  const routes = ['/ranking/for-you', '/videos/ranking/for-you', '/posts/ranking/for-you', '/posts', '/posts/global/recommended?compact=1'];
  const samples = [];
  for (const route of routes) {
    const result = await get(route);
    assert.equal(result.status, 200);
    assert.equal((result.data.posts || result.data.items).length, 3);
    const { reads, checks, bytes } = result;
    samples.push({ route, reads, checks, bytes });
  }
  t.diagnostic(JSON.stringify(samples));
  assert.deepEqual(samples.map(sample => sample.checks), [1,1,1,1,1]);
  assert.equal(samples[2].reads, samples[0].reads);
  const stats = getHomeMetrics();
  assert.deepEqual(stats.totals, { pages: 5, short: 5, empty: 0, eligible: 5,
    attempted: 0, failed: 0, added: 0, filled: 0, stillShort: 5, stillEmpty: 0 });
  assert.equal(stats.durationMs.service.count, 5);
  assert.deepEqual(stats.bodyBytes, {
    compact: { count: 1, p95: samples[4].bytes },
    legacy: { count: 1, p95: samples[3].bytes },
    ranking: { count: 3, p95: samples[0].bytes },
  });
  assert.ok(stats.durationMs.service.p95 >= stats.durationMs.scoring.p95);
  const snapshot = await getOperationsMetricsSnapshot();
  assert.deepEqual(snapshot.home, stats);
  const rendered = renderPrometheusMetrics(snapshot).split('\n').filter(line => line.startsWith('socialsky_home_'));
  assert.ok(rendered.includes('socialsky_home_total{event="eligible"} 5'));
  assert.ok(rendered.includes('socialsky_home_body_bytes{kind="compact",quantile="0.95"} ' + samples[4].bytes));
  const published = JSON.stringify([snapshot.home, rendered]);
  for (const secret of [String(viewer), String(creator), token, 'fixture-', 'example.test']) assert.ok(!published.includes(secret));

  const full = await get('/posts/global/recommended?limit=2&compact=1');
  assert.equal(full.data.posts.length, 2);
  assert.ok(full.data.nextCursor);
  const head = getHomeMetrics();
  assert.equal(head.totals.pages, 6);
  assert.equal(head.totals.short, 5);
  assert.equal((await get('/posts?cursor=' + encodeURIComponent(full.data.nextCursor))).data.posts.length, 1);
  assert.ok((await get('/posts?cursor=invalid')).data.resetRequired);
  assert.deepEqual(getHomeMetrics(), head, 'continuations and cursor resets are excluded');
  const compact = async (length: number, path = '/posts') => {
    const legacy = await get(path + '?limit=20');
    const small = await get(path + '?limit=20&compact=1');
    const { currentVideo, preloadVideos, ...shared } = legacy.data;
    assert.equal(shared.posts.length, length);
    assert.deepEqual(currentVideo, shared.posts[0]);
    assert.deepEqual(preloadVideos, shared.posts.slice(1, 3));
    assert.deepEqual(small.data, shared);
    assert.equal(small.reads, legacy.reads);
    assert.ok(small.bytes < legacy.bytes);
    assert.ok(small.bytes <= 35000);
    t.diagnostic(JSON.stringify({ path, length, legacy: legacy.bytes, compact: small.bytes, reads: small.reads }));
  };
  await compact(3);
  await Post.collection.insertMany(Array.from({ length: 17 }, (_, i) => post(i + 3)));
  await compact(20);
  const complete = getHomeMetrics();
  assert.equal(complete.bodyBytes.compact.count, head.bodyBytes.compact.count + 2);
  await Follow.create([{ follower: viewer, following: creator }, { follower: creator, following: viewer }]);
  await compact(20, '/posts/following');
  await compact(20, '/posts/friends');
  await User.updateOne({ _id: viewer }, { $inc: { tokenVersion: 1 } });
  for (const route of routes) assert.equal((await get(route)).status, 401);
  assert.deepEqual(getHomeMetrics(), complete, 'denials are excluded');
});

test('Home p95 has a fixed rolling window and does no work proportional to request history', () => {
  const { windowSize, durationMs } = getHomeMetrics();
  for (let i = 0; i < windowSize * 2; i++) {
    recordHomePage({ limit: 20, initial: 20, delivered: 20, eligible: false, failed: false,
      scoringMs: 1, serviceMs: i < windowSize ? 500 : 10 });
  }
  const current = getHomeMetrics();
  assert.equal(current.durationMs.service.count - durationMs.service.count, 2 * windowSize);
  assert.equal(current.durationMs.service.p95, 10);
});
