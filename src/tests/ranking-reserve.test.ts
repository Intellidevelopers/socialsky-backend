import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import mongoose, { Types } from 'mongoose';
import { User } from '../modules/auth/auth.schema';
import { Follow } from '../modules/follow/follow.schema';
import Post from '../modules/posts/posts.schema';
import '../modules/sounds/sound.schema';
import { env } from '../config/env';
import { reserveKey, publicReserve } from '../modules/ranking/public-reserve';
import { candidateService } from '../modules/ranking/candidate.service';
import { getHomeMetrics } from '../modules/ranking/home.metrics';
import { rankingService } from '../modules/ranking/ranking.service';
import { cacheService } from '../shared/services/cache.service';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('For You fills a short first page when inaccessible posts exhaust the candidate windows', {
  skip: !uri && !process.env.CI && 'Requires a disposable local replica',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  const initial = env.RANKING_PUBLIC_RESERVE;
  t.after(() => { env.RANKING_PUBLIC_RESERVE = initial; });
  env.RANKING_PUBLIC_RESERVE = false;
  const dbName = 'test_reserve_' + randomUUID().replace(/-/g, '');
  await mongoose.connect(uri, { dbName });
  t.after(async () => {
    mongoose.set('debug', false);
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Promise.all([User.init(), Post.init(), Follow.init()]);
  const [viewer, other, stranger, ...creators] = Array.from({ length: 23 }, () => new Types.ObjectId());
  await User.collection.insertMany([viewer, other, stranger, ...creators].map((_id, i) => ({
    _id, username: 'author' + i, email: _id + '@example.test', isEmailVerified: true, blockedUsers: [],
  })));
  const at = Date.now();
  const make = (i: number, restricted: boolean) => ({
    _id: new Types.ObjectId(), user: restricted ? stranger : creators[i % creators.length],
    mediaType: 'video' as const, mediaProcessingStatus: 'ready' as const, isDeleted: false,
    visibility: restricted ? 'friends' as const : 'public' as const,
    text: (restricted ? 'restricted' : 'eligible') + i, createdAt: new Date(at - (i + (restricted ? 0 : 100)) * 60000),
    views: (restricted ? 3000 : 1500) - i, playbackUrl: 'https://example.test/p/' + i + '/master.m3u8',
  });
  const eligible = Array.from({ length: 100 }, (_, i) => make(i, false));
  const restricted = Array.from({ length: 100 }, (_, i) => make(i, true));
  await Post.collection.insertMany(eligible);
  let reads = 0;
  let poolReads = 0;
  mongoose.set('debug', (_: string, op: string) => {
    if (op === 'aggregate') poolReads++;
    if (op === 'find' || op === 'findOne' || op === 'aggregate') reads++;
  });
  const request = async (user = viewer, cursor?: string) => {
    const count = reads;
    const start = performance.now();
    const page = await rankingService.getForYouFeed(user, { limit: 20, seed: 51, cursor });
    const metrics = {
      rows: page.items.length, creators: new Set(page.items.map(p => String(p.user._id))).size,
      reads: reads - count, bytes: Buffer.byteLength(JSON.stringify(page)), ms: performance.now() - start
    };
    return { page, metrics };
  };
  const control = await request();
  t.diagnostic(JSON.stringify({ ordinary: control.metrics }));
  assert.equal(control.metrics.rows, 20);
  env.RANKING_PUBLIC_RESERVE = true;
  const ordinary = await request();
  assert.equal(ordinary.metrics.reads, control.metrics.reads);
  assert.equal(ordinary.metrics.bytes, control.metrics.bytes);
  assert.deepEqual(ordinary.page.items, control.page.items);
  assert.equal(await cacheService.getJson(reserveKey), null);
  const known = new Set(eligible.map(row => String(row._id)));
  await Post.collection.insertMany(restricted);
  env.RANKING_PUBLIC_RESERVE = false;
  const inaccessible = await request();
  assert.equal(inaccessible.metrics.rows, 0);
  env.RANKING_PUBLIC_RESERVE = true;
  const before = cacheService.getMetrics();
  const challenge = await request();
  const warm = await request(other);
  t.diagnostic(JSON.stringify({ baseline: inaccessible.metrics, challenge: challenge.metrics, warm: warm.metrics, hits: cacheService.getMetrics().hits - before.hits }));
  for (const { page, metrics } of [challenge, warm]) {
    assert.equal(metrics.rows, 20);
    assert.equal(metrics.creators, 20);
    assert.ok(metrics.bytes <= 35000);
    assert.ok(page.items.every(row => known.has(String(row._id))));
    assert.ok(page.nextCursor);
  }
  assert.equal(challenge.metrics.reads - warm.metrics.reads, 2);
  const home = getHomeMetrics();
  assert.deepEqual(home.totals, { pages: 5, short: 3, empty: 3, eligible: 3,
    attempted: 2, failed: 0, added: 40, filled: 2, stillShort: 1, stillEmpty: 1 });
  assert.equal(home.durationMs.refill.count, 2);
  t.diagnostic(JSON.stringify({ home }));
  if (process.env.KRUVIQ_RESERVE_BENCHMARK === '1') {
    const times = { noReuse: [] as number[], reuse: [] as number[] };
    for (let i = -3; i < 30; i++) {
      for (const mode of (i % 2 ? ['reuse', 'noReuse'] : ['noReuse', 'reuse']) as (keyof typeof times)[]) {
        if (mode === 'noReuse') await cacheService.del([reserveKey]);
        const sample = await request();
        assert.deepEqual(sample.page.items, challenge.page.items);
        assert.equal(sample.metrics.reads, mode === 'noReuse' ? 13 : 11);
        if (i >= 0) times[mode].push(sample.metrics.ms);
      }
    }
    const summary = (samples: number[]) => {
      const sorted = samples.sort((a, b) => a - b);
      return { n: sorted.length, p50: sorted[14], p95: sorted[28], p99: sorted[29] };
    };
    t.diagnostic(JSON.stringify({ noReuse: summary(times.noReuse), reuse: summary(times.reuse) }));
  }
  const ids = await cacheService.getJson<string[]>(reserveKey);
  assert.ok(ids && ids.length && ids.length <= 150);
  assert.ok(ids.every(id => known.has(id)));
  const next = await request(viewer, challenge.page.nextCursor!);
  assert.equal(next.metrics.rows, 20);
  assert.equal(new Set([...next.page.items, ...challenge.page.items].map(row => String(row._id))).size, 40);

  // Preserve a pinned winner, avoid recent watches and keep the original
  // winner if authorization or hydration of the optional refill fails.
  const postId = String(eligible[17]._id);
  await User.updateOne({ _id: other }, { $set: { watchHistory: [{ postId: eligible[0]._id }] } });
  const pinned = () => rankingService.getForYouFeed(other, { postId, limit: 20, seed: 51 });
  const page = await pinned();
  assert.equal(String(page.items[0]._id), postId);
  assert.equal(new Set(page.items.map(row => String(row._id))).size, 20);
  assert.ok(page.items.every(row => String(row._id) !== String(eligible[0]._id)));
  const hydrate = candidateService.hydrateWinners.bind(candidateService);
  const outage = t.mock.method(candidateService, 'hydrateWinners', async (ids: string[], user?: Types.ObjectId | null) => {
    if (ids.length > 1) throw Error('refill failed');
    return hydrate(ids, user);
  });
  assert.deepEqual((await pinned()).items, [page.items[0]]);
  outage.mock.restore();
  assert.equal(getHomeMetrics().totals.failed, 1);

  // A cached pool cannot retain access for a viewer or suppress it for another.
  await User.updateOne({ _id: viewer }, { $addToSet: { blockedUsers: creators[0] } });
  await User.updateOne({ _id: creators[1] }, { $addToSet: { blockedUsers: viewer } });
  await User.updateOne({ _id: creators[2] }, { $set: { 'privacy.privateAccount': true } });
  await Post.updateOne({ _id: eligible[3]._id }, { $set: { isDeleted: true } });
  await Post.updateOne({ _id: eligible[4]._id }, { $set: { mediaProcessingStatus: 'failed' } });
  await Post.updateOne({ _id: eligible[5]._id }, { $addToSet: { notInterestedBy: viewer } });
  await Post.updateOne({ _id: eligible[6]._id }, { $set: { visibility: 'private' } });
  const after = await request();
  assert.equal(after.metrics.rows, 20);
  const forbidden = new Set(creators.slice(0, 3).map(String));
  const gone = new Set(eligible.slice(3, 7).map(row => String(row._id)));
  assert.ok(after.page.items.every(p => !forbidden.has(String(p.user._id)) && !gone.has(String(p._id))));
  const different = await request(other);
  assert.ok(different.page.items.some(row => String(row._id) === String(eligible[5]._id)));

  // Reverting the server setting retires only reserve-based continuations.
  env.RANKING_PUBLIC_RESERVE = false;
  const reverted = await request(viewer, challenge.page.nextCursor!);
  assert.equal(reverted.page.resetRequired, true);
  assert.equal((await request(viewer, ordinary.page.nextCursor!)).metrics.rows, 20);
  assert.equal((await request()).metrics.rows, 0);
  env.RANKING_PUBLIC_RESERVE = true;
  await cacheService.del([reserveKey]);
  const readsBeforeRefresh = poolReads;
  const refreshes = await Promise.all(Array.from({ length: 8 }, () => publicReserve()));
  assert.equal(poolReads - readsBeforeRefresh, 2);
  assert.ok(refreshes.every(pool => pool.join(',') === refreshes[0].join(',')));
  await cacheService.del([reserveKey]);
  const failure = t.mock.method(Post, 'aggregate', () => ({ option: async () => { throw Error('unavailable'); } }));
  const missing = await request();
  assert.equal(missing.metrics.rows, 0);
  assert.equal(await cacheService.getJson(reserveKey), null);
  failure.mock.restore();
  assert.equal(getHomeMetrics().totals.failed, 2);
  assert.equal((await request()).metrics.rows, 20);
});
