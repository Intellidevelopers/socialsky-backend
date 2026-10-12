#!/usr/bin/env node

const { MongoClient } = require('mongodb');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const uri = process.env.DB_URI || process.env.MONGODB_URI || process.env.MONGO_URI;
const batchSize = Number(process.env.SEARCH_BACKFILL_BATCH_SIZE || 500);

if (!uri) {
  console.error('DB_URI, MONGODB_URI, or MONGO_URI is required to backfill search fields.');
  process.exit(1);
}

const normalizeSearchText = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');

const normalizeSearchToken = (value) =>
  normalizeSearchText(value)
    .replace(/^#/, '')
    .replace(/[^a-z0-9_ ]/g, '')
    .trim();

const flush = async (collection, ops) => {
  if (ops.length === 0) return 0;
  await collection.bulkWrite(ops, { ordered: false });
  return ops.length;
};

const backfillCollection = async ({ collection, projection, buildUpdate, label }) => {
  let ops = [];
  let updated = 0;

  const cursor = collection.find({}, { projection }).batchSize(batchSize);
  for await (const doc of cursor) {
    const $set = buildUpdate(doc);
    ops.push({
      updateOne: {
        filter: { _id: doc._id },
        update: { $set },
      },
    });

    if (ops.length >= batchSize) {
      updated += await flush(collection, ops);
      ops = [];
      console.log(`[search-backfill] ${label}: queued ${updated}`);
    }
  }

  updated += await flush(collection, ops);
  console.log(`[search-backfill] ${label}: queued ${updated} updates`);
  return updated;
};

const run = async () => {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  const db = client.db();

  try {
    const totals = {};

    totals.users = await backfillCollection({
      collection: db.collection('users'),
      label: 'users',
      projection: { fullName: 1, username: 1 },
      buildUpdate: (doc) => ({
        searchFullName: normalizeSearchText(doc.fullName),
        searchUsername: normalizeSearchText(doc.username),
      }),
    });

    totals.posts = await backfillCollection({
      collection: db.collection('posts'),
      label: 'posts',
      projection: { text: 1 },
      buildUpdate: (doc) => ({
        searchText: normalizeSearchText(doc.text),
      }),
    });

    totals.stories = await backfillCollection({
      collection: db.collection('stories'),
      label: 'stories',
      projection: { text: 1 },
      buildUpdate: (doc) => ({
        searchText: normalizeSearchText(doc.text),
      }),
    });

    totals.recentSearches = await backfillCollection({
      collection: db.collection('recentsearches'),
      label: 'recentsearches',
      projection: { query: 1 },
      buildUpdate: (doc) => ({
        normalizedQuery: normalizeSearchToken(doc.query),
      }),
    });

    console.log(JSON.stringify({ completedAt: new Date().toISOString(), totals }, null, 2));
  } finally {
    await client.close();
  }
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
