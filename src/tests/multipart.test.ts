import test from 'node:test';
import assert from 'node:assert/strict';
import { initSocket } from '../config/socket';
import { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import app from '../app';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';
import { Follow } from '../modules/follow/follow.schema';
import { Message, Chat } from '../modules/chat/chat.schema';
import Post from '../modules/posts/posts.schema';
import { JobModel } from '../jobs/models/job.model';
import { storageService } from '../shared/services/storage.service';
import logger from '../shared/logger';

import { randomUUID } from 'node:crypto';
import { partSize, UploadSession } from '../modules/posts/multipart';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;

test('signed part binds the checksum and size without a generated empty-body CRC', async () => {
  Object.assign(env.R2, { BUCKET: 'test', ACCESS_KEY_ID: 'test', SECRET_ACCESS_KEY: 'test', ENDPOINT: 'https://storage.invalid' });
  // Build an isolated client with in-memory credentials. Presigning performs no I/O.
  const path = require.resolve('../shared/services/storage.service');
  delete require.cache[path];
  const service = require(path).storageService;
  const { grant, contentMD5 } = await service.signPart('incoming/test', 'sample', 1, partSize, 'f'.repeat(32));
  const query = new URL(grant).searchParams;
  assert.equal(contentMD5, Buffer.alloc(16, 255).toString('base64'));
  assert.equal(query.get('X-Amz-SignedHeaders'), 'content-length;content-md5;host');
  assert.equal(query.has('x-amz-checksum-crc32'), false);
  assert.equal(query.get('X-Amz-Expires'), '300');
});

test('multipart recovery, ownership, integrity and cancellation', {
  skip: !uri && !process.env.CI && 'Requires a disposable local replica set',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  logger.silent = true;
  const dbName = 'test_multipart_' + new Types.ObjectId();
  await mongoose.connect(uri, { dbName });
  const servers = [app.listen(0, '127.0.0.1'), app.listen(0, '127.0.0.1')];
  const socket = await initSocket(servers[0]);
  t.after(async () => {
    await socket.close();
    for (const server of servers) { server.closeAllConnections(); server.close(); }
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Promise.all([Post.init(), User.init(), Follow.init(), JobModel.init(), Chat.init(), Message.init()]);
  const bases = servers.map(server => 'http://127.0.0.1:' + (server.address() as AddressInfo).port);

  const ids = [new Types.ObjectId(), new Types.ObjectId(), new Types.ObjectId()];
  const [owner, viewer] = ids;
  const tokens = ids.map(id => jwt.sign({ id: String(id), sid: String(id), tokenVersion: 1 },
    env.JWT.SECRET, { expiresIn: '5m' }));
  await User.collection.insertMany(ids.map(id => ({
    _id: id, username: 'test_' + id, email: id + '@example.test', isEmailVerified: true,
    tokenVersion: 1, devices: [{ _id: id, isActivated: true }], blockedUsers: [],
  })));
  const request = (url: string, actor = 0, init: RequestInit = {}, server = 0) =>
    fetch(bases[server] + '/api/v1/posts' + url, { ...init, headers: {
      Authorization: 'Bearer ' + tokens[actor], ...init.headers,
    }, signal: AbortSignal.timeout(10000) });

  await t.test('page a 1000-comment thread including nested replies and new arrivals', async () => {
    const replies = Array.from({ length: 26 }, (_, i) => ({ _id:new Types.ObjectId(), user:viewer, text:'reply ' + i, likes:[], isDeleted:false }));
    const comments = Array.from({ length: 1000 }, (_,i) => ({ _id:new Types.ObjectId(), user:viewer, text:'comment ' + i,
      replies:i ? [] : replies, likes:[], isDeleted:false }));
    const post = await Post.create({ user:owner, text:'thread', mediaType:'text', visibility:'public', comments });
    const url = '/' + post._id;
    const legacy = await (await request(url)).text();
    const first = await (await request(url+'?commentLimit=20')).text();
    const page = JSON.parse(first).data;
    assert.equal(JSON.parse(legacy).data.comments.length,1000);
    assert.equal(page.comments.length,20);
    assert.equal(page.post.commentsCount,1000);
    assert.equal(page.nextCommentCursor,980);
    assert.equal(page.comments[0].replies.length,10);
    assert.equal(page.comments[0].nextReplyCursor,16);
    const reply = async (before:number) => (await (await request(url+'/comments/'+comments[0]._id+'/replies?before='+before)).json() as any).data;
    assert.equal((await reply(16)).replies[0].text,'reply 15');
    assert.equal((await reply(6)).replies.length,6);
    assert.equal((await reply(6)).nextReplyCursor,null);
    await Post.updateOne({_id:post._id}, { $push:{comments:{$each:[{...comments[1],_id:new Types.ObjectId(),text:'new'}],$position:0}} });
    const second = (await (await request(url+'?commentLimit=20&before='+page.nextCommentCursor)).json() as any).data;
    assert.equal(second.comments[0].text,'comment 20');
    assert.equal((await request(url+'?commentLimit=999')).status,400);
    const summary = await (await request(url+'?commentLimit=0')).text();
    assert.equal(JSON.parse(summary).data.comments.length,0);
    assert.ok(first.length < legacy.length / 10);
    t.diagnostic(JSON.stringify({ fullBytes:Buffer.byteLength(legacy), firstPageBytes:Buffer.byteLength(first), summaryBytes:Buffer.byteLength(summary) }));
    await Post.deleteOne({ _id:post._id });
  });

  const parts = new Map<string, { PartNumber: number; ETag: string; Size: number }[]>();
  const size = partSize * 2 + 17;
  let last = '';
  let promotions = 0;
  storageService.startMultipart = async object => { last = object; parts.set(object, []); return randomUUID(); };
  storageService.listParts = async object => {
    if (!parts.has(object)) throw Object.assign(Error('gone'), { name: 'NoSuchUpload' });
    return parts.get(object)!;
  };
  storageService.signPart = async (_key, _id, n, bytes, hash) => ({
    grant: 'https://storage.invalid/' + n + '/' + bytes, contentMD5: Buffer.from(hash,'hex').toString('base64'), expiresIn: 300,
  });
  storageService.finishMultipart = async (object, _, listed) => {
    assert.equal(listed.length, 3);
    parts.delete(object);
    throw Error('completion response lost');
  };
  storageService.assertObjectExists = async () => ({ ContentType: 'video/mp4', ContentLength: size, $metadata: {} });
  storageService.abortMultipart = async object => { parts.delete(object); };
  storageService.promoteUpload = async (object, _, __, key) => {
    promotions++;
    assert.ok(object.startsWith('incoming/'));
    return { key, url: 'https://media.invalid/' + key };
  };
  const payload = { size, contentType:'video/mp4', fileName:'sample.mp4' };
  const key = randomUUID();
  const send = async (suffix = '', body: any = payload, actor = 0, id = key) =>
    request('/uploads/multipart/' + id + suffix, actor, { method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' } });
  const cancel = (id: string) => request('/uploads/multipart/' + id, 0, { method:'DELETE' });
  env.RESUMABLE_UPLOADS = false;
  assert.equal((await send()).status,503);
  env.RESUMABLE_UPLOADS = true;
  assert.equal((await send('', { ...payload, size: 101*1024**2 })).status,413);
  const {generation} = (await (await send()).json() as any).data;
  assert.ok(generation);
  const input = { generation, number:1, checksum:'a'.repeat(32) };
  const complete = () => send('/complete', { generation, mediaType:'video', text:'sample', visibility:'private' });
  assert.equal((await send('/part', input, 1)).status,404);
  assert.equal((await send('/part', {...input,number:4})).status,400);
  assert.equal((await send('/part', {...input,checksum:'bad'})).status,400);
  assert.equal((await complete()).status,400);
  for (let n=1; n<=3; n++) {
    const response = await send('/part',{ ...input, number:n });
    const {grant} = (await response.json() as any).data;
    const bytes = n===3 ? 17 : partSize;
    assert.ok(grant.endsWith('/' + bytes));
    const part = { PartNumber:n, ETag:'bad', Size:bytes };
    parts.get(last)!.push(part);
    assert.equal((await send()).status,400);
    part.ETag = '"' + input.checksum + '"';
    const { acknowledged } = (await (await send()).json() as any).data;
    assert.deepEqual(acknowledged, [1,2,3].slice(0,n));
  }
  assert.equal((await send('/part', {...input,checksum:'b'.repeat(32)})).status,409);
  assert.equal((await complete()).status,500);
  assert.equal((await (await send()).json() as any).data.assembled,true);
  const saved = await complete();
  assert.equal(saved.status,201);
  const { post } = (await saved.json() as any).data;
  assert.equal(post.visibility,'private');
  assert.equal((await (await send()).json() as any).data.postId,post._id);
  assert.equal(promotions,1);
  assert.equal(await Post.countDocuments({ user:owner }),1);
  assert.equal(await JobModel.countDocuments(),1);
  const status = (await (await request('/'+post._id+'/status')).json() as any).data;
  assert.equal((await request('/'+post._id+'/status?version='+status.version)).status,204);
  assert.equal((await (await cancel(key)).json() as any).data.cancelled,true);
  assert.equal((await send()).status,409);
  assert.ok((await complete()).status>=400);
  const killed = randomUUID();
  await send('', payload, 0, killed);
  assert.equal((await (await cancel(killed)).json() as any).data.cancelled,true);
  assert.equal((await send('',payload,0,killed)).status,409);
  assert.equal(parts.has(last),false);
  await t.test('cancel between storage completion and Mongo commit prevents publication', async () => {
    const race = randomUUID();
    const plan = (await (await send('', payload, 0, race)).json() as any).data;
    for (let number = 1; number <= 3; number++) {
      const grant = await send('/part', { ...input, number, generation: plan.generation }, 0, race);
      assert.equal(grant.status, 200);
      parts.get(last)!.push({ PartNumber: number, ETag: input.checksum, Size: number === 3 ? 17 : partSize });
    }
    storageService.finishMultipart = async key => { parts.delete(key); };
    const promote = storageService.promoteUpload;
    storageService.promoteUpload = async (...args) => {
      assert.equal((await (await cancel(race)).json() as any).data.cancelled, true);
      return promote(...args);
    };
    const rejected = await send('/complete', { mediaType: 'video', generation: plan.generation }, 0, race);
    assert.equal(rejected.status, 409);
    assert.equal(await Post.exists({ user: owner, submissionKey: race }), null);
    assert.equal(await JobModel.countDocuments(), 1);
    storageService.promoteUpload = promote;
  });

  const expired = randomUUID();
  const first = (await (await send('',payload,0,expired)).json() as any).data;
  await UploadSession.updateOne({ _id: owner+'/'+expired },{ $set:{expiresAt:new Date(0)} });
  const renewed = (await (await send('',payload,0,expired)).json() as any).data;
  assert.notEqual(first.generation,renewed.generation);
  assert.equal((await send('/part',{...input,generation:first.generation},0,expired)).status,409);
});
