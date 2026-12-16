import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, before, after } from 'node:test';
import mongoose, { Types } from 'mongoose';
import { CACHE_LIMITS, CacheService, cacheKeys, cacheService } from '../shared/services/cache.service';
import { hashtagService } from '../modules/hashtags/hashtag.service';
import { rankingService } from '../modules/ranking/ranking.service';
import { candidateService } from '../modules/ranking/candidate.service';
import { Follow } from '../modules/follow/follow.schema';
import { User } from '../modules/auth/auth.schema';
import Post from '../modules/posts/posts.schema';
import '../modules/sounds/sound.schema';

test('cache holds its byte, key, namespace and concurrent read limits and sweeps abandoned keys', async t => {
  let now = 0;
  const limits = { ...CACHE_LIMITS, bytes: 512, entries: 10, flights: 2, namespaces: 3 };
  const cache = new CacheService(limits, () => now);
  const firstVersion = await cache.getNamespaceVersion('feed', 'a');
  for (let i = 0; i < 1000; i++) {
    await cache.setJson(String(i), 'x'.repeat(96), 1);
    await cache.bumpNamespaceVersion('feed', String(i));
    const metrics = cache.getMetrics();
    assert.ok(metrics.bytes <= limits.bytes && metrics.entries <= limits.entries && metrics.namespaces <= limits.namespaces);
  }
  assert.notEqual(await cache.getNamespaceVersion('feed', 'a'), firstVersion);
  assert.equal(await cache.getJson('0'), null);
  assert.equal(await cache.getJson('999'), 'x'.repeat(96));
  t.diagnostic(JSON.stringify(cache.getMetrics()));
  await cache.setJson('999', 'x'.repeat(limits.bytes), 2);
  assert.equal(await cache.getJson('999'), null);
  let calls = 0;
  await Promise.all(Array.from({length: 8}, () => cache.getOrSet('same', async () => ++calls)));
  assert.equal(calls, 1);
  await assert.rejects(cache.getOrSet('fail', async () => { throw Error('failed'); }));
  assert.equal(await cache.getOrSet('fail', async () => 42), 42);
  const waits = Array.from({length: 8}, (_, i) => cache.getOrSet('read' + i, async () => {
    await new Promise(resolve => setImmediate(resolve));
    return i;
  }));
  await Promise.resolve();
  assert.equal(cache.getMetrics().flights, limits.flights);
  await Promise.all(waits);
  now += limits.namespaceTTL + 1;
  cache.sweep();
  for (const name of ['bytes', 'entries', 'flights', 'namespaces'] as const) assert.equal(cache.getMetrics()[name], 0);
});

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
const integration = uri ? test : test.skip;
const dbName = 'ranking_' + randomUUID().replace(/-/g, '');
before(async () => {
  if (!uri) return;
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/\?replicaSet=rs0$/);
  assert.equal(process.env.NODE_ENV, 'test');
  await mongoose.connect(uri, { dbName });
  await Promise.all([User.init(), Post.init(), Follow.init()]);
});
after(async () => {
  if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const oid = () => new Types.ObjectId();
const keys = (page: {items: any[]}) => page.items.map(item => item.text);
integration('live author flags, private rows, removed lookahead, stable retry, expiration and viewer scope', async t => {
  const viewer = oid(), mutual = oid(), author = oid(), blocked = oid();
  await User.collection.insertMany([viewer, mutual, author, blocked].map(_id => ({
    _id, username: String(_id), email: String(_id) + '@test.invalid', isEmailVerified: true,
    blockedUsers: _id === blocked ? [viewer] : [],
  })) as any);
  await Follow.insertMany([{ follower: viewer, following: mutual }, { follower: mutual, following: viewer }]);
  const rows = ['A','B','C','D','E','F','X'].map((text, index) => ({
    _id: oid(), text, user: index === 6 ? blocked : index % 2 ? author : mutual, mediaType: 'video', views: 200,
    mediaProcessingStatus: 'ready', playbackUrl: 'https://invalid.test/file.m3u8', isDeleted: false, visibility: 'public',
    likes: [viewer], bookmarks: [viewer], comments: [{ text: 'secret', isDeleted: false }, { isDeleted: true }],
    createdAt: new Date(Date.now() - index * 1000),
  }));
  await Post.collection.insertMany(rows as any);
  const hydrated: string[][] = [];
  const hydrate = candidateService.hydrateWinners.bind(candidateService);
  t.mock.method(candidateService, 'hydrateWinners', (ids: string[], id: Types.ObjectId) => {
    hydrated.push(ids);
    return hydrate(ids, id);
  });
  const first = await rankingService.getForYouFeed(viewer, { limit: 6, seed: 17 });
  assert.equal(first.items.length, 6);
  assert.equal(hydrated.flat().length, 6);
  for (const row of first.items) {
    assert.equal(row.user.isFollowing, String(row.user._id) === String(mutual));
    assert.equal(row.user.isFollower, row.user.isFollowing);
    assert.equal(row.likesCount, 1);
    assert.equal(row.commentsCount, 1);
    assert.equal(row.isLiked && row.isBookmarked, true);
    assert.ok(!JSON.stringify(row).includes('secret'));
  }

  const sid = randomUUID();
  const cursor = Buffer.from(JSON.stringify({v: 2, t: 'for-you', sid, i: 2, s: 17})).toString('base64');
  const key = cacheKeys.feedSession('for-you', String(viewer), sid);
  await cacheService.setJson(key, { feedType: 'for-you', seed: 17, postIds: rows.map(row => row._id), exhausted: true });
  await Post.updateOne({_id: rows[2]._id}, {isDeleted: true});
  const second = await rankingService.getForYouFeed(viewer, {limit: 2, cursor});
  assert.deepEqual(keys(second), ['D', 'E']);
  assert.deepEqual(keys(await rankingService.getForYouFeed(viewer, {limit: 2, cursor})), keys(second));
  const last = await rankingService.getForYouFeed(viewer, {limit: 2, cursor: second.nextCursor!});
  assert.deepEqual(keys(last), ['F']);
  assert.equal(last.hasMore, false);
  assert.equal(last.nextCursor, null);
  await Follow.deleteOne({follower: viewer, following: mutual});
  await Post.updateOne({_id: rows[3]._id}, {notInterestedBy: [viewer]});
  const changed = await rankingService.getForYouFeed(viewer, {limit: 2, cursor});
  assert.deepEqual(keys(changed), ['E','F']);
  assert.equal(changed.items[0].user.isFollowing, false);
  assert.equal(changed.items[0].user.isFollower, true);
  const reset = {items: [], hasMore: false, nextCursor: null, resetRequired: true};
  assert.deepEqual(await rankingService.getForYouFeed(author, {limit: 2, cursor}), reset);
  assert.deepEqual(await rankingService.getFollowingFeed(viewer, {limit: 2, cursor}), reset);
  await cacheService.del([key]);
  assert.deepEqual(await rankingService.getForYouFeed(viewer, {limit: 2, cursor}), reset);
});

integration('following keeps public reposts, friends rechecks mutual follows and hashtag pages retain rank order', async () => {
  const viewer = oid(), friend = oid(), creator = oid();
  await User.collection.insertMany([viewer, friend, creator].map(_id => ({
    _id, username: String(_id), email: String(_id) + '@test.invalid', isEmailVerified: true,
  })) as any);
  await Follow.insertMany([{ follower: viewer, following: friend }, { follower: friend, following: viewer }]);
  const rows = Array.from({length: 6}, (_, index) => ({
    _id: oid(), text: 'tag' + index, user: index === 0 ? creator : friend,
    mediaType: 'text', views: 200, mediaProcessingStatus: 'none', isDeleted: false,
    visibility: 'public', hashtags: ['continuation'], reposts: index === 0 ? [friend] : [],
    createdAt: new Date(Date.now() - index * 60000),
  }));
  await Post.collection.insertMany(rows as any);
  const following = await rankingService.getFollowingFeed(viewer, {limit: 1});
  assert.deepEqual(keys(following), ['tag0']);
  assert.equal(following.items[0].user.isFollowing, false);
  const friends = await rankingService.getFriendsFeed(viewer, {limit: 2});
  assert.ok(friends.nextCursor);
  assert.ok(friends.items.every(post => post.user.isFollowing && post.user.isFollower));
  await Follow.deleteOne({ follower: friend, following: viewer });
  const next = await rankingService.getFriendsFeed(viewer, {limit: 2, cursor: friends.nextCursor});
  assert.ok(next.items.every(post => String(post.user._id) !== String(friend)));

  const all = await hashtagService.getFeed('continuation', undefined, 10, viewer);
  const paged = [];
  let cursor: string | undefined;
  do {
    const page = await hashtagService.getFeed('continuation', cursor, 2, viewer);
    assert.ok(page.items.length && paged.length < rows.length);
    paged.push(...page.items);
    cursor = page.nextCursor || undefined;
  } while (cursor);
  assert.equal(paged.length, rows.length);
  assert.deepEqual(keys({ items: paged }), keys(all));
});
