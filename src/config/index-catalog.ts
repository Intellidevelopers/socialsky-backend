import { mongo } from 'mongoose';

interface IndexSpec {
  collection: string;
  key: Record<string, 1 | -1>;
  options?: mongo.CreateIndexesOptions;
}

// Additive indexes for correctness, retention and bounded worker sweeps.
// Legacy retention and unrelated indexes are deliberately left untouched.
const required: IndexSpec[] = [
  { collection: 'guardianpairs', key: { key: 1 }, options: { unique: true } },
  { collection: 'guardianpairs', key: { guardian: 1 } },
  { collection: 'guardianpairs', key: { teen: 1 } },
  { collection: 'wallettransactions', key: { user: 1, _id: -1 } },
  { collection: 'adcampaigns', key: { advertiserId: 1, _id: -1 } },
  { collection: 'ratelimits', key: { key: 1 }, options: { unique: true } },
  { collection: 'ratelimits', key: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
  { collection: 'chats', key: { pairKey: 1 }, options: { unique: true, partialFilterExpression: { pairKey: { $type: 'string' } } } },
  { collection: 'chats', key: { requestRecipient: 1, requestState: 1, _id: -1 } },
  { collection: 'posts', key: { likes: 1, isDeleted: 1, _id: -1 } },
  { collection: 'posts', key: { bookmarks: 1, isDeleted: 1, _id: -1 } },
  { collection: 'posts', key: { sound: 1, isDeleted: 1, _id: -1 } },
  { collection: 'posts', key: { user: 1, isDeleted: 1, _id: -1 } },
  { collection: 'posts', key: { user: 1, submissionKey: 1 }, options: {
    name: 'post_submission_once', unique: true, partialFilterExpression: { submissionKey: { $type: 'string' } },
  } },
  { collection: 'posts', key: { mediaProcessingStatus: 1, processingDeadlineAt: 1 } },
  { collection: 'jobs', key: { dedupeKey: 1 }, options: { unique: true, sparse: true } },
  { collection: 'jobs', key: { status: 1, availableAt: 1, priority: 1, createdAt: 1 } },
  { collection: 'jobs', key: { status: 1, lockExpiresAt: 1, priority: 1, availableAt: 1 } },
  { collection: 'otps', key: { email: 1, type: 1 }, options: { unique: true } },
  { collection: 'tokenblacklists', key: { tokenHash: 1 }, options: { unique: true } },
  { collection: 'erasurereceipts', key: { receiptId: 1 }, options: { unique: true } },
  { collection: 'erasurereceipts', key: { userId: 1 }, options: { unique: true } },
  { collection: 'erasureassets', key: { receiptId: 1 } },
  { collection: 'watchhistoryitems', key: { postId: 1, userId: 1 } },
  { collection: 'watchhistoryitems', key: { userId: 1, postId: 1 }, options: { unique: true } },
  { collection: 'watchhistoryitems', key: { userId: 1, watchedAt: -1, _id: -1 } },
  { collection: 'watchhistoryevents', key: { userId: 1, eventId: 1 }, options: { unique: true } },
  { collection: 'watchhistoryevents', key: { createdAt: 1 }, options: { expireAfterSeconds: 604800 } },
  { collection: 'playbacktelemetries', key: { user: 1, eventId: 1 }, options: { unique: true, sparse: true } },
  { collection: 'playbacktelemetries', key: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
  { collection: 'uploadsessions', key: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
  { collection: 'workerheartbeats', key: { heartbeatAt: 1 }, options: { expireAfterSeconds: 300 } },
];

export async function inspectCatalog(db: mongo.Db, apply = false): Promise<{
  transactional: boolean; missing: string[]; conflicts: string[]; created: number; required: number;
}> {
  const hello = await db.admin().command({ hello: 1 });
  const transactional = !!hello.setName || hello.msg === 'isdbgrid';
  if (!transactional && apply) throw new Error('Transactions require a replica set or sharded deployment');
  const missing: string[] = [];
  const conflicts: string[] = [];
  const pending: IndexSpec[] = [];
  for (const name of new Set(required.map(index => index.collection))) {
    const collection = db.collection(name);
    const indexes = await collection.listIndexes().toArray().catch((error: any) => {
      if (error.code === 26) return [];
      throw error;
    });
    for (const spec of required.filter(item => item.collection === name)) {
      const candidate = indexes.find(index => JSON.stringify(index.key) === JSON.stringify(spec.key));
      const label = name + '.' + Object.keys(spec.key).join('+');
      const wanted = spec.options || {};
      if (!candidate) {
        missing.push(label);
        pending.push(spec);
      } else if (!!candidate.unique !== !!wanted.unique || !!candidate.sparse !== !!wanted.sparse ||
        candidate.expireAfterSeconds !== wanted.expireAfterSeconds ||
        JSON.stringify(candidate.partialFilterExpression) !== JSON.stringify(wanted.partialFilterExpression)) {
        conflicts.push(label);
      }
    }
  }
  if (apply && !conflicts.length && pending.length) {
    for (const spec of pending) await db.collection(spec.collection).createIndex(spec.key, spec.options);
    const verified = await inspectCatalog(db);
    return { ...verified, created: pending.length };
  }
  return { transactional, missing, conflicts, created: 0, required: required.length };
}

if (require.main === module) {
  const run = async () => {
    const uri = process.env.P0_DB_URI;
    const name = process.env.P0_DB_NAME;
    if (!uri || !name || !/^[a-zA-Z0-9_-]+$/.test(name) || ['admin', 'local', 'config'].includes(name)) {
      throw new Error('Specify P0_DB_URI and P0_DB_NAME explicitly');
    }
    const client = new mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
    try {
      const result = await inspectCatalog(client.db(name), process.argv.includes('--apply'));
      console.log(JSON.stringify(result));
      if (!result.transactional || result.missing.length || result.conflicts.length) process.exitCode = 2;
    } finally {
      await client.close();
    }
  };
  run().catch((error: any) => {
    console.error('Catalog verification failed. Check connection, topology and duplicate keys.', error.code || error.name);
    process.exitCode = 1;
  });
}
