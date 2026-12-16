// Run separately using node -r ts-node/register/transpile-only --test scripts/verify-settings-pages.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mongo: { MongoClient, ObjectId } } = require('mongoose');
const { inspectCatalog } = require('../src/config/index-catalog');

test('settings pagination preserves results and reduces examined documents for sparse owners', async t => {
  const uri = process.env.KRUVIQ_TEST_MONGO_URI;
  assert.equal(process.env.NODE_ENV, 'test');
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/\?replicaSet=rs0$/);
  const client = await MongoClient.connect(uri);
  const name = 'test_settings_pages_' + new ObjectId();
  const db = client.db(name);
  t.after(async () => {
    try {
      if (db.databaseName === name) await db.dropDatabase();
    } finally {
      await client.close();
    }
  });

  const owner = new ObjectId();
  const other = new ObjectId();
  const datasets = [
    ['wallettransactions', id => ({ user: id, amount: 1 }), { user: owner }, 21],
    ['adcampaigns', id => ({ advertiserId: id, name: 'Campaign' }), { advertiserId: owner }, 21],
    ['posts', id => ({ likes: [id], isDeleted: false, visibility: 'public', mediaType: 'video' }),
      { likes: owner, isDeleted: false, visibility: 'public', mediaType: 'video' }, 25],
  ];
  const count = 3000;
  // The existing wallet owner index can filter, but doesn't order a user's history.
  await db.collection('wallettransactions').createIndex({ user: 1 });
  for (const [name, make] of datasets) {
    const docs = Array.from({length: count}, (_, i) => make(i % 25 === 0 ? owner : other));
    await db.collection(name).insertMany(docs);
  }
  const read = async ([collection, , filter, limit]) => {
    const page = () => db.collection(collection).find(filter).sort({_id: -1}).limit(limit);
    const ids = (await page().toArray()).map(row => row._id.toString());
    const stats = (await page().explain('executionStats')).executionStats;
    assert.equal(ids.length, limit);
    return { ids, examined: stats.totalDocsExamined };
  };
  const before = await Promise.all(datasets.map(read));
  const catalog = await inspectCatalog(db, true);
  assert.deepEqual(catalog.conflicts, []);
  assert.deepEqual(catalog.missing, []);
  const after = await Promise.all(datasets.map(read));
  const results = datasets.map(([collection, , , limit], i) => {
    assert.deepEqual(after[i].ids, before[i].ids);
    assert.equal(after[i].examined, limit);
    assert.ok(before[i].examined > after[i].examined);
    return { collection, limit, before: before[i].examined, after: after[i].examined };
  });
  t.diagnostic(JSON.stringify({ documentsPerCollection: count, matchesPerCollection: count / 25, results }));
});
