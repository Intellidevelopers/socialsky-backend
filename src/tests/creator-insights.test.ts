import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import app from '../app';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';
import Post from '../modules/posts/posts.schema';
import { WatchHistoryItem } from '../modules/watch-history/watch-history.schema';
import logger from '../shared/logger';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('Creator insights reconcile for the owner and suppress small audiences', {
  skip: !uri && !process.env.CI && 'Requires disposable local replica',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  const dbName = 'test_insights_' + randomUUID().replace(/-/g, '');
  logger.silent = true;
  await mongoose.connect(uri, { dbName, autoIndex:false });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, 'listening');
  const oid = () => new Types.ObjectId();
  const [creator, other, ...viewers] = Array.from({ length:12 },oid);
  await User.collection.insertMany([creator, other, ...viewers].map((_id,i) => ({
    _id, username:'private_name'+i, email:_id+'@example.test', isEmailVerified:true, tokenVersion:1,
    devices:[{ _id, isActivated:true }],
  })) as any);
  const root = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/v1/posts/me/insights';
  async function get(owner: Types.ObjectId | null, query = '') {
    const token = owner && jwt.sign({ id:String(owner), sid:String(owner), tokenVersion:1 }, env.JWT.SECRET, { expiresIn:'5m' });
    return fetch(root+query,{ headers:token ? {Authorization:'Bearer '+token} : {}, signal:AbortSignal.timeout(10000) });
  }
  async function read(owner: Types.ObjectId) {
    const response = await get(owner);
    const raw = await response.text();
    assert.equal(response.status,200,raw.slice(0,120));
    assert.match(response.headers.get('cache-control') ?? '',/private.*no-store/);
    assert.doesNotMatch(raw,/private_name|example.test|[a-f0-9]{24}|earning|revenue|password/);
    const data = JSON.parse(raw).data;
    assert.deepEqual(Object.keys(data).sort(),['audience','formats','limit','minimumAudience','totals']);
    return { ...data, bytes:Buffer.byteLength(raw) };
  }
  assert.equal((await get(null)).status,401);
  assert.equal((await get(creator,'?userId='+other)).status,400);
  assert.equal((await read(creator)).totals.posts,0);
  const post = (overrides = {}) => ({
    _id:oid(), user:creator, visibility:'public', isDeleted:false, mediaProcessingStatus:'ready', mediaType:'video',
    playbackUrl:'https://media.invalid/h.m3u8', views:1000, ...overrides,
  });
  const video = post({ views:19, likes:[viewers[1],viewers[1],viewers[2]],
    comments:[{isDeleted:false},{isDeleted:true},{}] });
  const photo = post({ mediaType:'image', views:11, likes:[viewers[1]] });
  await Post.collection.insertMany([video,photo,post({isDeleted:true}),post({visibility:'private'}),
    post({mediaProcessingStatus:'failed'}),post({mediaProcessingStatus:'processing'}),post({user:other})] as any);
  const watch = (userId: Types.ObjectId, postId: Types.ObjectId) => ({userId,postId,watchedAt:new Date()});
  await WatchHistoryItem.collection.createIndex({userId:1,postId:1},{unique:true});
  await WatchHistoryItem.collection.insertMany([
    watch(creator,video._id), ...viewers.slice(0,9).flatMap(id=>[watch(id,video._id),watch(id,photo._id)]),
    ...Array.from({length:1000},()=>watch(oid(),oid())),
  ]);
  const stats = async () => (await WatchHistoryItem.collection.find({
    postId:{ $in:[video._id,photo._id] },userId:{ $nin:[creator] },
  }).project({ userId:1,_id:0 }).explain('executionStats')).executionStats;
  const prior = await stats();
  await WatchHistoryItem.createIndexes();
  const after = await stats();
  t.diagnostic(JSON.stringify({priorDocs:prior.totalDocsExamined,priorKeys:prior.totalKeysExamined,
    indexedDocs:after.totalDocsExamined,indexedKeys:after.totalKeysExamined}));
  assert.equal(after.nReturned,18);
  assert.ok(after.totalDocsExamined + after.totalKeysExamined < prior.totalDocsExamined + prior.totalKeysExamined);
  const small = await read(creator);
  assert.equal(small.minimumAudience,10);
  assert.equal(small.audience,null);
  assert.deepEqual(small.totals,{posts:2,views:30,likes:3,comments:2});
  assert.deepEqual(small.formats.image,{posts:1,views:11,likes:1,comments:0});
  assert.deepEqual(small.formats.video,{posts:1,views:19,likes:2,comments:2});
  assert.deepEqual((await read(other)).totals,{posts:1,views:1000,likes:0,comments:0});
  await WatchHistoryItem.collection.insertOne(watch(viewers[9],video._id));
  const current = await read(creator);
  assert.deepEqual(current.audience,{viewers:10});
  assert.equal(current.bytes < 500,true);
  t.diagnostic(JSON.stringify({status:200,bytes:current.bytes,totals:current.totals,viewers:current.audience.viewers}));
  await User.updateOne({_id:creator},{$set:{blockedUsers:[viewers[9]]}});
  assert.equal((await read(creator)).audience,null);
  await User.updateOne({_id:creator},{$set:{blockedUsers:[]}});
  await User.updateOne({_id:viewers[9]},{$set:{blockedUsers:[creator]}});
  assert.equal((await read(creator)).audience,null);
  await User.updateOne({_id:viewers[9]},{$set:{blockedUsers:[],suspendedAt:new Date()}});
  assert.equal((await read(creator)).audience,null);
  await User.updateOne({_id:viewers[9]},{$set:{suspendedAt:null}});
  await WatchHistoryItem.deleteMany({userId:viewers[9]});
  assert.equal((await read(creator)).audience,null);
  await Post.collection.insertMany(Array.from({ length:55 },()=>post({views:2})) as any);
  const limited = await read(creator);
  assert.equal(limited.limit,50);
  assert.equal(limited.totals.views,100);
  assert.equal(limited.audience,null);
});
