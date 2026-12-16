import test from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { once } from 'node:events';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import app from '../app';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';
import { Chat, Message } from '../modules/chat/chat.schema';
import { Story } from '../modules/story/story.schema';
import { Follow } from '../modules/follow/follow.schema';
import { SocketService } from '../shared/services/socket.service';
import { initSocket } from '../config/socket';
import logger from '../shared/logger';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('message request gates on a disposable replica', {
  skip: !uri && !process.env.CI && 'Set KRUVIQ_TEST_MONGO_URI to a disposable loopback replica',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  const dbName = 'test_chat_requests_' + new Types.ObjectId();
  logger.silent = true;
  await mongoose.connect(uri, { dbName });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const io = await initSocket(server);
  const events: string[] = [];
  const emit = SocketService.emitToUser;
  SocketService.emitToUser = async (_user, event) => { events.push(event); };
  t.after(async () => {
    SocketService.emitToUser = emit;
    await io.close();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Promise.all([User.init(), Chat.init(), Message.init(), Follow.init()]);
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const ids = Array.from({ length: 26 }, () => String(new Types.ObjectId()));
  const [alice,bob,carol] = ids;
  await User.collection.insertMany(ids.map(id => ({
    _id: new Types.ObjectId(id), username: 'user_' + id, email: id + '@example.test', isEmailVerified: true,
    tokenVersion: 1, devices: [{ _id: new Types.ObjectId(id), isActivated: true }], blockedUsers: [],
  })));
  const token = (id: string) => jwt.sign({ id, sid:id, tokenVersion:1 }, env.JWT.SECRET, {expiresIn:'5m'});
  async function call(actor: string, method: string, path: string, body?: any, expected = 200) {
    const response = await fetch(base + '/api/v1' + path, { method, headers: {
      Authorization: 'Bearer ' + token(actor), 'Content-Type':'application/json',
    }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    const json = await response.json() as any;
    if (expected) assert.equal(response.status,expected, method + ' ' + path + ' returned ' + response.status + ' ' + json.message);
    return {status:response.status, data:json.data};
  }

  await t.test('unknown contacts cannot turn a recipient or legacy empty chat into an unsolicited conversation', async t => {
    const empty = await Chat.create({ participants:[carol,bob] });
    const first = await call(alice,'POST','/chat/messages',{recipientId:bob,text:'hello'},0);
    const second = await call(carol,'POST','/chat/messages',{chatId:empty.id,text:'hello'},0);
    const inbox = (await call(bob,'GET','/chat')).data.data;
    const snapshot = { status:[first.status,second.status], messages:await Message.countDocuments(),
      inbox:inbox.length, emissions:events.length };
    t.diagnostic(JSON.stringify(snapshot));
    assert.deepEqual(snapshot,{ status:[403,404], messages:0, inbox:0, emissions:0 });
  });

  const inbox = async (actor: string) => (await call(actor,'GET','/chat/requests')).data.requests;
  const gate = async (actor: string, other: string) => (await call(actor,'GET','/chat/recipient/' + other)).data.access;
  const request = (sender: string, recipientId: string, note = 'Hello', status = 200) =>
    call(sender,'POST','/chat/requests',{recipientId,note},status);
  const decide = (actor: string,id: string,decision = 'accept',status = 200) =>
    call(actor,'PATCH','/chat/requests/' + id,{decision},status);

  await t.test('only recipient can accept, even on repeated requests, retries and concurrent decisions',async () => {
    await Follow.create({follower:alice,following:bob});
    assert.equal(await gate(alice,bob),'request');
    await Promise.all([request(alice,bob,' Hello '),request(alice,bob)]);
    await request(alice,bob,'replacement');
    const rows = await inbox(bob);
    assert.equal(rows.length,1);
    const [{_id:chatId,sender,note}] = rows;
    assert.equal(note,'Hello');
    assert.equal(sender._id,alice);
    assert.equal(sender.email,undefined);
    assert.deepEqual(await inbox(alice),[]);
    assert.equal(await gate(alice,bob),'pending');
    assert.equal(await gate(bob,alice),'incoming');
    assert.equal((await call(bob,'GET','/chat')).data.data.length,0);
    assert.equal((await call(alice,'GET','/chat')).data.data.length,0);
    await decide(alice,chatId,'accept',404);
    await decide(carol,chatId,'accept',404);
    await call(alice,'GET','/chat/'+chatId+'/peer',undefined,404);
    await call(bob,'GET','/chat/'+chatId+'/messages',undefined,404);
    await call(bob,'POST','/chat/'+chatId+'/seen',{},404);
    await call(alice,'POST','/chat/messages',{chatId,text:'again'},404);
    await call(bob,'POST','/chat/messages',{recipientId:alice,text:'reply'},403);
    assert.deepEqual((await call(alice,'POST','/share/chat',{type:'profile',targetId:carol,chatIds:[chatId]})).data,[]);
    const story = await Story.create({user:bob,type:'text',text:'Story',expiresAt:new Date(Date.now()+60000)});
    await call(alice,'POST','/stories/'+story.id+'/interactions',{action:'reply',text:'again'},403);

    const socketURL = base + '/socket.io/?EIO=4&transport=polling';
    const sid = JSON.parse((await (await fetch(socketURL)).text()).slice(1)).sid;
    const poll = socketURL + '&sid=' + sid;
    await fetch(poll,{method:'POST',body:'40'+JSON.stringify({token:token(alice)})});
    const connected = JSON.parse((await (await fetch(poll)).text()).split('\x1e')[0].slice(2));
    const socket = io.sockets.sockets.get(connected.sid)!;
    const emitTyping = async () => {
      for (const name of ['typing','stop_typing']) await socket.listeners(name)[0]({chatId,recipientId:bob});
    };
    await emitTyping();
    await socket.listeners('mark_seen')[0]({chatId});
    assert.equal(await Message.countDocuments(),0);
    assert.deepEqual(events,[]);
    const result = await Promise.all([decide(bob,chatId,'accept',0),decide(bob,chatId,'accept',0)]);
    assert.deepEqual(result.map(r => r.status).sort(),[200,404]);
    assert.equal(result.find(r=>r.status===200)?.data.chatId,chatId);
    assert.equal(await Message.countDocuments(),1);
    const accepted = await Message.findOne({chat:chatId}).lean();
    assert.equal(accepted?.text,'Hello');
    assert.deepEqual(accepted?.readBy,[]);
    assert.equal((await call(bob,'GET','/chat')).data.data.length,1);
    assert.deepEqual(await inbox(bob),[]);
    assert.deepEqual(events,[]);
    await emitTyping();
    assert.deepEqual(events,['user_typing','user_stop_typing']);
    socket.disconnect(true);
    await call(bob,'POST','/chat/messages',{chatId,text:'reply'},201);
    await call(alice,'POST','/chat/messages',{recipientId:bob,text:'thanks'},201);
    assert.equal(await Message.countDocuments({chat:chatId}),3);
  });

  await t.test('declining an introduction on a legacy empty chat clears the note and stops repeat attempts',async () => {
    await request(carol,bob);
    const row = (await inbox(bob)).find((r:any) => r.sender._id===carol);
    const {_id} = row;
    assert.equal(await Chat.countDocuments({participants:{$all:[bob,carol]}}),1);
    await decide(bob,_id,'decline');
    await decide(bob,_id,'accept',404);
    await request(carol,bob,'again',404);
    assert.equal(await gate(carol,bob),'closed');
    assert.equal((await Chat.findById(_id).select('+requestNote'))?.requestNote,undefined);
    assert.equal(await Message.countDocuments({chat:_id}),0);
  });

  await t.test('blocks invalidate pending requests and remain effective after unblock',async () => {
    const [sender,recipient] = ids.slice(3);
    await request(sender,recipient);
    const [{_id}] = await inbox(recipient);
    await call(recipient,'POST','/settings/block-user',{targetUserId:sender});
    assert.deepEqual(await inbox(recipient),[]);
    await decide(recipient,_id,'accept',404);
    await request(sender,recipient,'again',404);
    await call(recipient,'POST','/settings/unblock-user',{targetUserId:sender});
    assert.deepEqual(await inbox(recipient),[]);
    assert.equal((await Chat.findById(_id).select('+requestNote'))?.requestNote,undefined);
  });

  await t.test('real legacy history and contacts followed by recipient remain reachable',async () => {
    const [sender,recipient,known] = ids.slice(5);
    const chat = await Chat.create({participants:[sender,recipient]});
    await Message.create({chat:chat._id,sender:recipient,text:'earlier'});
    await call(sender,'POST','/chat/messages',{chatId:chat.id,text:'reply'},201);
    await Follow.create({follower:recipient,following:known});
    assert.equal(await gate(known,recipient),'open');
    await call(known,'POST','/chat/messages',{recipientId:recipient,text:'hi'},201);
    assert.equal((await call(recipient,'GET','/chat')).data.data.length,2);
  });

  await t.test('reject invalid, private and blocked requests and recheck privacy when deciding',async () => {
    const [sender,recipient] = ids.slice(8);
    await request(sender,recipient,'   ',400);
    await request(sender,recipient,'a'.repeat(241),400);
    await request(sender,recipient,'\u{1f600}'.repeat(121),400);
    await request(sender,sender,'hello',404);
    await User.updateOne({_id:recipient},{'privacy.privateAccount':true});
    await request(sender,recipient,'hello',404);
    await User.updateOne({_id:recipient},{'privacy.privateAccount':false});
    await request(sender,recipient);
    const [{_id}] = await inbox(recipient);
    await User.updateOne({_id:sender},{'privacy.privateAccount':true});
    assert.deepEqual(await inbox(recipient),[]);
    await decide(recipient,_id,'accept',404);
    assert.equal(await Message.countDocuments({chat:_id}),0);
  });

  await t.test('eleven simultaneous first attempts enforce one ten-request window per sender',async t => {
    const sender = ids[10];
    const results = await Promise.all(ids.slice(11,22).map(other=>request(sender,other,'hello',0)));
    const allowed = results.filter(r=>r.status===200).length;
    t.diagnostic(JSON.stringify({attempts:results.length,allowed}));
    assert.equal(allowed,10);
    assert.equal(results.filter(r=>r.status===429).length,1);
    assert.equal(await Chat.countDocuments({participants:sender,requestState:'pending'}),10);
    await mongoose.connection.collection('ratelimits').updateOne({key:'rl:chat-request:'+sender},
      {$set:{expiresAt:new Date(0)}});
    const reset = await Promise.all(ids.slice(11,22).map(other=>request(sender,other,'hello',0)));
    assert.equal(reset.filter(r=>r.status===200).length,10);
    assert.equal(reset.filter(r=>r.status===429).length,1);
  });

  await t.test('keyset pages cap at twenty and do not repeat requests',async () => {
    const recipient = ids[25];
    await Chat.insertMany(ids.slice(0,22).map(sender=>({
      participants:[sender,recipient],requestRecipient:recipient,requestNote:'hello',requestState:'pending',
    })));
    const first = (await call(recipient,'GET','/chat/requests')).data;
    const second = (await call(recipient,'GET','/chat/requests?before='+first.nextCursor)).data;
    assert.ok(first.requests.length<=20);
    assert.equal(second.nextCursor,null);
    assert.equal(new Set([...first.requests,...second.requests].map(r=>r._id)).size,21);
    await call(recipient,'GET','/chat/requests?before=bad',undefined,400);
  });
});