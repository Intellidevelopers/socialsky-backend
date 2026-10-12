#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { MongoClient, ObjectId } = require('mongodb');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const uri = process.env.DB_URI || process.env.MONGODB_URI || process.env.MONGO_URI;
const failOnCollscan = process.argv.includes('--fail-on-collscan');
const outIndex = process.argv.indexOf('--out');
const outPath = outIndex >= 0 ? process.argv[outIndex + 1] : '';

if (!uri) {
  console.error('DB_URI, MONGODB_URI, or MONGO_URI is required to run the Mongo explain audit.');
  process.exit(1);
}

const sampleId = new ObjectId('000000000000000000000001');
const recentDate = new Date(Date.now() - 72 * 60 * 60 * 1000);

const querySpecs = [
  {
    name: 'feed.forYou.fresh',
    collection: 'posts',
    build: (db) =>
      db.collection('posts')
        .find({
          isDeleted: false,
          visibility: 'public',
          mediaProcessingStatus: { $in: ['ready', 'none'] },
          createdAt: { $gte: recentDate },
        })
        .sort({ createdAt: -1 })
        .limit(75),
  },
  {
    name: 'feed.forYou.popular',
    collection: 'posts',
    build: (db) =>
      db.collection('posts')
        .find({
          isDeleted: false,
          visibility: 'public',
          mediaProcessingStatus: { $in: ['ready', 'none'] },
        })
        .sort({ views: -1, _id: -1 })
        .limit(45),
  },
  {
    name: 'feed.forYou.interest',
    collection: 'posts',
    build: (db) =>
      db.collection('posts')
        .find({
          hashtags: { $in: ['music', 'comedy', 'sports'] },
          isDeleted: false,
          visibility: 'public',
          mediaProcessingStatus: { $in: ['ready', 'none'] },
        })
        .sort({ views: -1, _id: -1 })
        .limit(30),
  },
  {
    name: 'feed.following',
    collection: 'posts',
    build: (db) =>
      db.collection('posts')
        .find({
          user: { $in: [sampleId] },
          isDeleted: false,
          visibility: { $in: ['public', 'friends'] },
          mediaProcessingStatus: { $in: ['ready', 'none'] },
        })
        .sort({ createdAt: -1 })
        .limit(150),
  },
  {
    name: 'notifications.inbox.cursor',
    collection: 'notifications',
    build: (db) =>
      db.collection('notifications')
        .find({ recipient: sampleId })
        .sort({ createdAt: -1, _id: -1 })
        .limit(21),
  },
  {
    name: 'notifications.unreadCount',
    collection: 'notifications',
    build: (db) =>
      db.collection('notifications')
        .find({ recipient: sampleId, isRead: false })
        .sort({ createdAt: -1, _id: -1 })
        .limit(21),
  },
  {
    name: 'chat.list.cursor',
    collection: 'chats',
    build: (db) =>
      db.collection('chats')
        .find({ participants: sampleId, isDeleted: false, deletedFor: { $ne: sampleId } })
        .sort({ updatedAt: -1, _id: -1 })
        .limit(21),
  },
  {
    name: 'chat.messages.cursor',
    collection: 'messages',
    build: (db) =>
      db.collection('messages')
        .find({ chat: sampleId, isDeleted: false, deletedFor: { $ne: sampleId } })
        .sort({ createdAt: -1, _id: -1 })
        .limit(51),
  },
  {
    name: 'chat.unreadByChat',
    collection: 'messages',
    build: (db) =>
      db.collection('messages')
        .find({ chat: sampleId, sender: { $ne: sampleId }, readBy: { $ne: sampleId }, isDeleted: false })
        .limit(1),
  },
  {
    name: 'search.users.prefix',
    collection: 'users',
    build: (db) =>
      db.collection('users')
        .find({ searchUsername: { $gte: 'a', $lt: 'a\uffff' } })
        .sort({ searchUsername: 1, _id: 1 })
        .limit(25),
  },
  {
    name: 'search.posts.text',
    collection: 'posts',
    build: (db) =>
      db.collection('posts')
        .find({ isDeleted: false, visibility: 'public', $text: { $search: 'music' } })
        .limit(25),
  },
  {
    name: 'search.hashtags.prefix',
    collection: 'hashtags',
    build: (db) =>
      db.collection('hashtags')
        .find({ tag: { $gte: 'm', $lt: 'm\uffff' } })
        .sort({ engagementScore: -1, followersCount: -1 })
        .limit(25),
  },
  {
    name: 'search.recent.prefix',
    collection: 'recentsearches',
    build: (db) =>
      db.collection('recentsearches')
        .find({ userId: sampleId, normalizedQuery: { $gte: 'm', $lt: 'm\uffff' } })
        .sort({ updatedAt: -1 })
        .limit(10),
  },
  {
    name: 'profileViews.ownerRecent',
    collection: 'profileviews',
    build: (db) =>
      db.collection('profileviews')
        .find({ profileOwner: sampleId })
        .sort({ createdAt: -1 })
        .limit(50),
  },
  {
    name: 'profileViews.ownerViewerThrottle',
    collection: 'profileviews',
    build: (db) =>
      db.collection('profileviews')
        .find({ profileOwner: sampleId, viewer: new ObjectId('000000000000000000000002') })
        .sort({ createdAt: -1 })
        .limit(1),
  },
  {
    name: 'live.active',
    collection: 'livestreams',
    build: (db) =>
      db.collection('livestreams')
        .find({ status: 'live' })
        .sort({ createdAt: -1 })
        .limit(20),
  },
  {
    name: 'live.byHostActive',
    collection: 'livestreams',
    build: (db) =>
      db.collection('livestreams')
        .find({ host: sampleId, status: 'live' })
        .sort({ startedAt: -1 })
        .limit(5),
  },
  {
    name: 'live.byCategory',
    collection: 'livestreams',
    build: (db) =>
      db.collection('livestreams')
        .find({ category: 'General', status: 'live' })
        .sort({ createdAt: -1 })
        .limit(20),
  },
  {
    name: 'playbackTelemetry.byPost',
    collection: 'playbacktelemetries',
    build: (db) =>
      db.collection('playbacktelemetries')
        .find({ post: sampleId })
        .sort({ occurredAt: -1 })
        .limit(100),
  },
  {
    name: 'playbackTelemetry.bySession',
    collection: 'playbacktelemetries',
    build: (db) =>
      db.collection('playbacktelemetries')
        .find({ sessionId: 'audit-session' })
        .sort({ occurredAt: 1 })
        .limit(100),
  },
];

const findStages = (plan, stageName, matches = []) => {
  if (!plan || typeof plan !== 'object') return matches;
  if (plan.stage === stageName) matches.push(plan);
  for (const value of Object.values(plan)) {
    if (Array.isArray(value)) {
      value.forEach((entry) => findStages(entry, stageName, matches));
    } else if (value && typeof value === 'object') {
      findStages(value, stageName, matches);
    }
  }
  return matches;
};

const summarize = (name, explain) => {
  const executionStats = explain.executionStats || {};
  const winningPlan = explain.queryPlanner?.winningPlan || {};
  const ixscanStages = findStages(winningPlan, 'IXSCAN');
  const collscanStages = findStages(winningPlan, 'COLLSCAN');

  return {
    name,
    nReturned: executionStats.nReturned ?? null,
    executionTimeMillis: executionStats.executionTimeMillis ?? null,
    totalKeysExamined: executionStats.totalKeysExamined ?? null,
    totalDocsExamined: executionStats.totalDocsExamined ?? null,
    indexes: ixscanStages.map((stage) => stage.indexName).filter(Boolean),
    hasCollectionScan: collscanStages.length > 0,
    winningPlanStage: winningPlan.stage || winningPlan.queryPlan?.stage || null,
  };
};

const run = async () => {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  const db = client.db();

  try {
    const results = [];
    for (const spec of querySpecs) {
      try {
        const explain = await spec.build(db).explain('executionStats');
        results.push(summarize(spec.name, explain));
      } catch (error) {
        results.push({
          name: spec.name,
          error: error.message,
        });
      }
    }

    const report = {
      generatedAt: new Date().toISOString(),
      database: db.databaseName,
      results,
    };

    const output = JSON.stringify(report, null, 2);
    if (outPath) {
      fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
      fs.writeFileSync(outPath, `${output}\n`);
    }
    console.log(output);

    if (failOnCollscan && results.some((result) => result.hasCollectionScan)) {
      process.exitCode = 2;
    }
  } finally {
    await client.close();
  }
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
