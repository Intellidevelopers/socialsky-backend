import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, before, after } from 'node:test';
import mongoose, { Types } from 'mongoose';
import { sessionProjection } from '../shared/middleware/auth.middleware';
import { Chat, Message } from '../modules/chat/chat.schema';
import { chatRepository } from '../modules/chat/chat.repository';
import { AdCampaign, AdCreative, AdGroup } from '../modules/ads/campaigns/campaigns.schema';
import { AdvertiserAccount } from '../modules/ads/advertiser/advertiser.schema';
import { AdvertiserWallet } from '../modules/ads/wallet/wallet.schema';
import { getEligibleAds } from '../modules/ads/delivery/delivery.service';
import { User } from '../modules/auth/auth.schema';
import Post from '../modules/posts/posts.schema';
import { rankingService } from '../modules/ranking/ranking.service';
import { scoringService } from '../modules/ranking/scoring.service';
import { featureService } from '../modules/ranking/feature.service';
import { diversityService } from '../modules/ranking/diversity.service';
import { contentPipeline, searchService } from '../modules/search/search.service';
import { WatchHistoryItem, WatchHistoryEvent } from '../modules/watch-history/watch-history.schema';
import * as history from '../modules/watch-history/watch-history.service';
import { migrateWatchHistory, recentPostIds } from '../modules/watch-history/watch-history.repository';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
const integration = uri ? test : test.skip;
const dbName = 'datapaths_' + randomUUID().replace(/-/g, '');
const oid = () => new Types.ObjectId();
const viewer = oid(), author = oid();
before(async () => {
  if (!uri) return;
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/\?replicaSet=rs0$/);
  assert.equal(process.env.NODE_ENV, 'test');
  await mongoose.connect(uri, { dbName });
  await Promise.all([User.init(), Post.init(), Chat.init(), Message.init(), WatchHistoryItem.init(), WatchHistoryEvent.init()]);
  await User.collection.insertMany([viewer, author].map(_id => ({
    _id, username: String(_id), email: String(_id) + '@test.invalid', isEmailVerified: true,
  })) as any);
});
after(async () => {
  if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

async function measure<T>(read: () => Promise<T>) {
  let count = 0;
  const previous = mongoose.get('debug');
  mongoose.set('debug', (_collection, method) => {
    if (['aggregate','find','findOne'].includes(method)) count++;
  });
  try {
    const result = await read();
    return { result, count };
  } finally {
    mongoose.set('debug', previous);
  }
}

integration('session projection selects one device and retains capability and revocation fields', async t => {
  const viewer = oid();
  await User.collection.insertOne({ _id: viewer, email: String(viewer) + '@test.invalid', isEmailVerified: true } as any);
  const devices = Array.from({ length: 200 }, () => ({ _id: oid(), isActivated: true, name: 'private-device' }));
  await User.collection.updateOne({ _id: viewer }, { $set: {
    devices, tokenVersion: 13, staffCapabilities: ['reports:moderate'], password: 'private-password',
  } } as any);
  const before = await User.findById(viewer, 'tokenVersion deletedAt suspendedAt isEmailVerified devices._id devices.isActivated +staffCapabilities').lean();
  const selected = await User.findById(viewer, sessionProjection(String(devices[37]._id))).lean();
  assert.equal(selected?.tokenVersion, 13);
  assert.deepEqual(selected?.staffCapabilities, ['reports:moderate']);
  assert.deepEqual(selected?.devices, [{ _id: devices[37]._id, isActivated: true }]);
  assert.ok(!JSON.stringify(selected).includes('private'));
  t.diagnostic('auth database projection bytes before=' + Buffer.byteLength(JSON.stringify(before))
    + ', after=' + Buffer.byteLength(JSON.stringify(selected)));
});

integration('legacy history converts once, preserves IDs, deduplicates writes, respects hides and clear', async t => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({
    _id: oid(), postId: oid(), progress: 0.1, watchedAt: new Date(Date.now() - 10_000 - i),
  }));
  await User.updateOne({ _id: viewer }, { watchHistory: rows });
  const user = await User.findById(viewer).lean();
  assert.equal(user?.watchHistory, undefined);
  const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  const legacy = await User.findById(viewer).select('+watchHistory').lean();
  t.diagnostic('user lookup bytes including history=' + size(legacy) + ', default=' + size(user));
  assert.ok(size(user) < 5000);
  await Promise.all([migrateWatchHistory(String(viewer)), migrateWatchHistory(String(viewer))]);
  assert.equal(await WatchHistoryItem.countDocuments({userId: viewer}), 1000);
  const copied = await User.findById(viewer).select('+watchHistory +watchHistoryMigrated').lean();
  assert.equal(copied?.watchHistoryMigrated, true);
  assert.equal(copied?.watchHistory.length, 1000);
  assert.equal((await User.findById(viewer).lean())?.watchHistoryMigrated, undefined);
  const target = rows[999];
  await Post.collection.insertOne({ _id: target.postId, user: author, visibility: 'public', isDeleted: false,
    mediaType: 'text', text: 'target', totalWatchTimeSeconds: 0, completedViews: 0 } as any);
  const event = { postId: String(target.postId), eventId: 'finished.1', watchedSeconds: 2.25, completed: true };
  await Promise.all(Array.from({ length: 4 }, () => history.addToWatchHistory(String(viewer), event)));
  const post = await Post.findById(target.postId).lean();
  assert.equal(post?.totalWatchTimeSeconds, 2.25);
  assert.equal(post?.completedViews, 1);
  assert.deepEqual(await recentPostIds(viewer, 1), [event.postId]);
  assert.equal(await WatchHistoryItem.countDocuments({userId: viewer}), 1000);
  const page = await history.getWatchHistory(String(viewer), 1);
  assert.equal(String(page.history[0]._id), String(target._id));
  assert.equal((await history.removeFromWatchHistory(String(author), String(target._id))).success, false);
  await User.updateOne({ _id: author }, { blockedUsers: [viewer] });
  assert.equal((await history.getWatchHistory(String(viewer), 1)).history.length, 0);
  await User.updateOne({ _id: author }, { blockedUsers: [] });
  assert.equal((await history.removeFromWatchHistory(String(viewer), String(target._id))).success, true);
  assert.equal(await User.exists({ _id: viewer, 'watchHistory.postId': target.postId }), null);
  assert.equal(await WatchHistoryItem.exists({ userId: viewer, postId: target.postId }), null);
  await history.clearWatchHistory(String(viewer));
  assert.equal(await User.exists({ _id: viewer, 'watchHistory.0': { $exists: true } }), null);
  await history.addToWatchHistory(String(viewer), event);
  assert.equal(await WatchHistoryItem.countDocuments({userId: viewer}), 0);
  assert.equal(await WatchHistoryEvent.countDocuments({userId: viewer}), 1);
  await assert.rejects(history.addToWatchHistory(String(viewer), { ...event, eventId: 'bad', watchedSeconds: -1 }));
});

integration('migration checks distinct IDs before commit and an empty migrated store cannot resurrect old activity', async t => {
  const user = oid(), postId = oid();
  const embedded = [1, 2].map(timestamp => ({ _id: oid(), postId, watchedAt: new Date(timestamp), progress: timestamp }));
  await User.collection.insertOne({ _id: user, email: String(user) + '@test.invalid', watchHistory: embedded } as any);
  const context = () => (rankingService as any).buildViewerContext(user);
  assert.equal((await context()).recentWatchedPostIds[0], String(postId));
  const skipped = t.mock.method(WatchHistoryItem, 'bulkWrite', async () => ({}));
  try {
    await assert.rejects(migrateWatchHistory(String(user)), /distinct post ID check/);
  } finally { skipped.mock.restore(); }
  assert.equal(await User.exists({ _id: user, watchHistoryMigrated: true }), null);
  await migrateWatchHistory(String(user));
  assert.equal(await WatchHistoryItem.countDocuments({userId: user}), 1);
  assert.equal(String((await WatchHistoryItem.findOne({userId: user}))?._id), String(embedded[1]._id));
  await WatchHistoryItem.deleteMany({userId: user});
  await migrateWatchHistory(String(user));
  assert.deepEqual((await context()).recentWatchedPostIds, []);
  assert.equal((await User.findById(user).select('+watchHistory').lean())?.watchHistory.length, 2);
  assert.equal((await history.removeFromWatchHistory(String(user), String(embedded[0]._id))).success, true);
  assert.equal(await User.exists({ _id: user, 'watchHistory.0': { $exists: true } }), null);
});

integration('one fallback batch regardless of inbox size with deleted previews and tie breaks', async t => {
  const rows = Array.from({ length: 50 }, () => ({_id: oid(), participants: [viewer, author], isDeleted: false,
    updatedAt: new Date(), lastMessage: oid()}));
  await Chat.collection.insertMany(rows as any);
  await Message.collection.insertMany(rows.flatMap(chat => [
    { _id: oid(), chat: chat._id, sender: author, text: 'visible', createdAt: new Date(1), isDeleted: false },
    { _id: oid(), chat: chat._id, sender: author, text: 'deleted', createdAt: new Date(2), isDeleted: true },
    { _id: chat.lastMessage, chat: chat._id, sender: author, text: 'hidden', createdAt: new Date(3), isDeleted: false, deletedFor: [viewer] },
  ]) as any);
  const counts = [];
  for (const limit of [1, 50]) {
    const old = await measure(async () => Promise.all(rows.slice(0, limit).map(chat =>
      Message.findOne({chat: chat._id, isDeleted: false, deletedFor: { $ne: viewer } })
        .populate('sender', '_id username fullName profilePhoto').sort({createdAt: -1, _id: -1}).lean())));
    const batch = await measure(() => chatRepository.getChats(viewer, {limit}));
    assert.equal(batch.result.chats.length, limit);
    for (const chat of batch.result.chats) {
      assert.equal(chat.lastMessage.text, 'visible');
      assert.equal(String(chat.lastMessage.sender._id), String(author));
    }
    counts.push(batch.count);
    t.diagnostic('chats=' + limit + ', legacy fallback alone=' + old.count + ', full page with fallback=' + batch.count);
  }
  assert.equal(counts[0], counts[1]);
  assert.ok(counts[1] <= 5);
});

integration('ad eligibility batches funding and child lookups without admitting rejected or unfunded campaigns', async t => {
  const advertiserId = oid();
  await AdvertiserAccount.collection.insertOne({_id: advertiserId, userId: author, businessName:'brand'} as any);
  await AdvertiserWallet.collection.insertOne({advertiserId, balance: 5} as any);
  const counts = [];
  for (const length of [1, 19]) {
    const campaigns = Array.from({length}, () => ({ _id: oid(), advertiserId, status: 'active',
      reviewStatus: 'approved', startDate: new Date(0), budgetType: 'lifetime', spentAmount: 1, totalBudget: 10 }));
    const groups = campaigns.map(c => ({ _id: oid(), campaignId: c._id, advertiserId, placements: ['feed'],
      status: 'active', targeting: { countries: ['NG'] } }));
    const creatives = groups.flatMap(g => ['approved', 'rejected'].map(moderationStatus => ({
      adGroupId: g._id, campaignId: g.campaignId, advertiserId, status: 'active', moderationStatus, placementType: 'feed',
    })));
    await AdCampaign.collection.insertMany(campaigns as any);
    await AdGroup.collection.insertMany(groups as any);
    await AdCreative.collection.insertMany(creatives as any);
    const legacy = await measure(async () => {
      const active = await AdCampaign.find({ status: 'active', reviewStatus: 'approved' })
        .populate({ path: 'advertiserId', populate: { path: 'userId', select: 'profilePhoto' } });
      for (const c of active) {
        await AdvertiserWallet.findOne({advertiserId: c.advertiserId});
        for (const group of await AdGroup.find({campaignId: c._id})) await AdCreative.find({adGroupId: group._id});
      }
      return active.length;
    });
    const batch = await measure(() => getEligibleAds(String(viewer), 'feed', {country: 'NG'}));
    assert.equal(batch.result.length, legacy.result);
    counts.push(batch.count);
    t.diagnostic('campaigns=' + legacy.result + ', old=' + legacy.count + ', new=' + batch.count);
  }
  assert.equal(counts[0], counts[1]);
  assert.ok(counts[1] <= 6);
  assert.equal((await getEligibleAds(String(viewer), 'feed', {country: 'UK'})).length, 0);
  await AdvertiserWallet.updateOne({advertiserId}, {balance: 0});
  assert.equal((await getEligibleAds(String(viewer))).length, 0);
});

integration('one common-term text scan preserves both candidate windows on skewed mixed media', async t => {
  const filter = { $text: { $search: 'music' } };
  const data = Array.from({length: 10000}, (_, index) => ({
    _id: oid(), user: author, visibility: 'public', isDeleted: false,
    searchText: 'music', text: 'music ' + index, hashtags: ['music'], views: 10000 - index,
    mediaType: index < 50 || index % 3 ? 'image' : 'video', mediaProcessingStatus: 'ready', createdAt: new Date(1),
  }));
  await Post.collection.insertMany(data as any);
  const old = (video: boolean) => Post.find({ ...filter, visibility: 'public', isDeleted: false,
    ...(video && {mediaType: 'video'}) }).sort({score: {$meta: 'textScore'}, views: -1, _id: -1}).limit(30).lean();
  const windows = await Promise.all([old(false), old(true)]);
  const before = await Promise.all([old(false).explain('executionStats'), old(true).explain('executionStats')]);
  const run = () => Post.aggregate(contentPipeline(filter, false, 20));
  const [current] = await run();
  const explain: any = await run().explain('executionStats');
  const examined = (report: any) => (report.executionStats || report.stages[0].$cursor.executionStats).totalDocsExamined;
  const previousDocs = examined(before[0]) + examined(before[1]);
  const nextDocs = examined(explain);
  t.diagnostic('search candidate documents examined before=' + previousDocs + ', after=' + nextDocs);
  assert.ok(previousDocs > 0 && nextDocs > 0 && nextDocs <= previousDocs / 2);
  const ids = (rows: any[]) => rows.map(row => String(row._id));
  assert.deepEqual(ids(current.posts), ids(windows[0].slice(0,20)));
  assert.deepEqual(ids(current.reels), ids(windows[1].slice(0,20)));
  const result = await searchService.search(viewer, 'music', 10, false);
  // The public order reranks the first 2x results by engagement and diversity.
  const context = { userId: viewer, interests: [], followingIds: [], blockedUserIds: [] };
  const expected = (rows: any[]) => {
    const scores = rows.slice(0, 20).map(row => scoringService.scoreForYouCandidate(
      row, featureService.extractFeatures(row, context)
    )).sort((a,b) => b.finalScore - a.finalScore);
    return diversityService.enforceCreatorDiversity(scores).slice(0, 10).map(row => row.post);
  };
  assert.deepEqual(ids(result.posts), ids(expected(windows[0])));
  assert.deepEqual(ids(result.reels), ids(expected(windows[1])));
});
