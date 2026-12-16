// Exercise the native archive path with synthetic records and isolated names.
// Never accepts an application database, an arbitrary namespace or a dump file.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { MongoClient, ObjectId } = require('mongoose').mongo;

async function run() {
  const uri = process.env.KRUVIQ_TEST_MONGO_URI || '';
  const docker = process.argv.includes('--docker-fixture');
  if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri) ||
      (docker && uri !== 'mongodb://127.0.0.1:27017/?replicaSet=rs0')) {
    throw new Error('Expected the disposable loopback test replica set');
  }
  const name = 'drill_' + randomBytes(12).toString('hex');
  const copy = name + '_restored';
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 4000 });
  const source = client.db(name);
  const target = client.db(copy);
  const started = Date.now();
  const tool = (binary, args, input) => execFileSync(docker ? 'docker' : binary,
    [...(docker ? ['exec', '-i', 'fixture', binary] : []), '--uri=' + uri, '--archive', '--gzip', ...args],
    { input, timeout: 60_000, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });

  try {
    await client.connect();
    const hello = await client.db('admin').command({ hello: 1 });
    assert.equal(hello.isWritablePrimary, true);
    assert.equal(hello.setName, 'rs0');
    for (const db of [source, target]) {
      assert.equal((await db.listCollections().toArray()).length, 0);
    }
    const postId = new ObjectId();
    await source.collection('posts').insertOne({ _id: postId, mediaProcessingStatus: 'queued', createdAt: new Date() });
    await source.collection('jobs').createIndex({ dedupeKey: 1 }, { unique: true, sparse: true });
    await source.collection('jobs').insertMany([
      { status: 'pending', dedupeKey: 'video:' + postId, payload: { postId } },
      { status: 'dead', attempts: 3 },
    ]);

    const archive = tool('mongodump', ['--db=' + name]);
    assert.ok(archive.length);
    const restoreStarted = Date.now();
    tool('mongorestore', ['--stopOnError', '--nsFrom=' + name + '.*', '--nsTo=' + copy + '.*'], archive);
    for (const collection of ['posts', 'jobs']) {
      const read = db => db.collection(collection).find({}).sort({ _id: 1 }).toArray();
      assert.deepEqual(await read(target), await read(source));
    }
    await assert.rejects(target.collection('jobs').insertOne({ dedupeKey: 'video:' + postId }), { code: 11000 });
    const recovered = await target.collection('jobs').updateOne(
      { status: 'pending', 'payload.postId': postId }, { $set: { status: 'processing' } });
    assert.equal(recovered.modifiedCount, 1);
    assert.equal(await source.collection('jobs').countDocuments({ status: 'pending' }), 1);
    console.log(JSON.stringify({ verifiedRecords: 3, archiveBytes: archive.length,
      restoreAndVerifyMs: Date.now() - restoreStarted, elapsedMs: Date.now() - started }));
  } finally {
    // Randomized fixtures intentionally remain inspectable until the disposable
    // replica is discarded. This drill never drops, truncates or overwrites data.
    await client.close();
  }
}

run().catch(error => {
  console.error('Isolated restore drill failed:', error.message);
  process.exitCode = 1;
});
