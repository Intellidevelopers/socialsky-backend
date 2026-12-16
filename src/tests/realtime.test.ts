import test from 'node:test';
import assert from 'node:assert/strict';
import { fork, ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { connect, until } from './realtime-wire';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import app from '../app';
import { env } from '../config/env';
import { initSocket, closeSocketAdapter } from '../config/socket';
import logger from '../shared/logger';
import { User } from '../modules/auth/auth.schema';
import { Notification } from '../modules/notifications/notifications.schema';
import { getSocketMetrics } from '../shared/metrics/socket.metrics';
import { notificationRepository } from '../modules/notifications/notifications.repository';
import { notificationService } from '../modules/notifications/notifications.service';
import { SocketService } from '../shared/services/socket.service';
import { AppError } from '../shared/errors/app-error';
import { chatRepository } from '../modules/chat/chat.repository';
import { Chat, Message } from '../modules/chat/chat.schema';
import Post from '../modules/posts/posts.schema';
import { logoutDevice } from '../modules/device-management/device-management.repository';
import { TokenBlacklistService } from '../shared/services/token-blacklist.service';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('two independent socket nodes relay committed data and enforce authorization', {
  skip: !uri && !process.env.CI && 'Requires a disposable loopback replica set',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  logger.silent = true;
  const dbName = 'test_relay_' + new Types.ObjectId();
  Object.assign(env.SOCKET, { COMMITTED_RELAY: true });
  await mongoose.connect(uri, { dbName });
  await Promise.all([User.init(), Chat.init(), Message.init(), Notification.init(), Post.init()]);
  const server = createServer(app);
  const io = await initSocket(server);
  let second: ChildProcess;
  const peers: WebSocket[] = [];
  async function start() {
    second = fork(require.resolve('./socket-node'), [], {
      env: { ...process.env, RELAY_TEST_DB: dbName, SOCKET_COMMITTED_RELAY:'true', JWT_SECRET:env.JWT.SECRET },
    });
    const [port] = await once(second, 'message', { signal: AbortSignal.timeout(45000) });
    return Number(port);
  }
  async function stop() {
    if (!second || second.exitCode !== null || second.signalCode !== null) return;
    const done = once(second, 'exit', { signal: AbortSignal.timeout(10000) });
    second.disconnect();
    await done;
  }
  t.after(async () => {
    for (const socket of peers) socket.close();
    await stop();
    await closeSocketAdapter();
    server.closeAllConnections();
    await io.close();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const local = (server.address() as AddressInfo).port;
  const remote = await start();
  const ids = Array.from({length:3}, () => new Types.ObjectId());
  const [sender, viewer, outsider] = ids;
  const tokens = ids.map(id => jwt.sign({ id:String(id), sid:String(id), tokenVersion:1 }, env.JWT.SECRET, { expiresIn:'10m' }));
  await User.collection.insertMany(ids.map(id => ({
    _id:id, username:'relay_' + id, email:id + '@example.test', isEmailVerified:true, tokenVersion:1,
    devices:[{_id:id,isActivated:true}], blockedUsers:[],
  })));
  const attach = async (port: number, actor: number) => {
    const client = await connect(port, tokens[actor]);
    peers.push(client.socket);
    return client;
  };
  const [a, b, other] = await Promise.all([attach(local,1),attach(remote,1),attach(remote,2)]);
  const notify = () => notificationService.createNotification({ sender, recipient:viewer, type:'comment', text:'visible' });
  await notify();
  await until(() => a.count('notification') > 0 && b.count('notification') > 0, 3000);
  t.diagnostic(JSON.stringify({ local:a.count('notification'),remote:b.count('notification'),unrelated:other.events.length }));
  assert.deepEqual([a.count('notification'),b.count('notification'),other.events.length],[1,1,0]);

  const chat = await Chat.create({participants:[sender,viewer], requestState:'accepted'});
  // A conversation that is no longer writable cannot leave a phantom send.
  await assert.rejects(chatRepository.saveMessage({
    sender,chat:new Types.ObjectId(),text:'never committed',
  }),/Chat unavailable/);
  assert.equal(await Message.countDocuments({text:'never committed'}),0);
  await Chat.updateOne({_id:chat._id},{$addToSet:{deletedFor:viewer}});
  const author = await attach(remote,0);
  const send = await fetch('http://127.0.0.1:' + local + '/api/v1/chat/messages', {
    method:'POST', headers:{Authorization:'Bearer '+tokens[0],'Content-Type':'application/json'},
    body:JSON.stringify({chatId:chat._id,text:'one message',tempId:'client-1'}),
  });
  assert.equal(send.status,201);
  assert.ok(await until(() => b.count('new_message')===1));
  const id = (await send.json() as any).data._id;
  assert.equal(b.events.find(e=>e[0]==='new_message')?.[1].tempId,undefined);
  assert.ok(await until(() => author.count('new_message')===1));
  assert.equal(author.events.find(e=>e[0]==='new_message')?.[1].tempId,'client-1');
  const history = async (actor: number) => {
    const response = await fetch('http://127.0.0.1:' + remote + '/api/v1/chat/' + chat._id + '/messages', {
      headers: { Authorization: 'Bearer ' + tokens[actor] },
    });
    assert.equal(response.status,200);
    return (await response.json() as any).data.data[0];
  };
  assert.equal((await history(0)).tempId,'client-1');
  await User.updateOne({_id:viewer},{$set:{'privacy.readReceipts':false}});
  assert.equal((await history(1)).tempId,undefined);
  await User.updateOne({_id:viewer},{$set:{'privacy.readReceipts':true}});
  await Message.updateOne({_id:id},{$push:{reactions:{emoji:'yes', users:[viewer]}}});
  assert.ok(await until(() => author.count('message_reacted')===1 && b.count('message_reacted')===1));
  const reacted = (events:[string,any][]) => events.find(e=>e[0]==='message_reacted')?.[1].reactions[0].hasReacted;
  assert.deepEqual([reacted(author.events),reacted(b.events)],[false,true]);
  await Message.updateOne({_id:id},{$set:{text:'edited',isEdited:true}});
  assert.ok(await until(() => b.count('message_edited')===1));
  assert.equal(b.events.find(e=>e[0]==='message_edited')?.[1].text,'edited');
  await Message.updateOne({_id:id},{$set:{isDeleted:true}});
  assert.ok(await until(() => b.count('message_deleted')===1));

  const rows = await Message.create([1,2,3].map(n=>({sender,chat:chat._id,text:String(n)})));
  // Wait for the observable inserts before revoking one row. With no
  // barrier, a slow reader correctly suppresses the already hidden message.
  assert.ok(await until(() => b.count('new_message')===4 && author.count('new_message')===4));
  await chatRepository.markMessagesAsRead(chat._id, viewer, false, [rows[0]._id]);
  await chatRepository.markMessagesAsRead(chat._id, viewer, true);
  await Message.updateOne({_id:rows[1]._id},{$addToSet:{deletedFor:viewer}});
  assert.ok(await until(() => b.count('message_deleted_for_me')===1));
  assert.equal(author.count('message_deleted_for_me'),0);
  assert.equal(author.count('message_seen'),2);
  assert.equal(b.count('message_seen'),0);
  assert.ok(!author.events.some(([event,data])=>event==='message_seen' && data.messageId===String(rows[0]._id)));
  assert.equal(b.count('new_message'),4);

  const video = await Post.create({user:viewer,mediaType:'video',mediaProcessingStatus:'processing',visibility:'private'});
  await Post.updateOne({_id:video._id},{$set:{mediaProcessingStatus:'failed'}});
  assert.ok(await until(() => b.count('post:video-processing')===1));

  const session = await mongoose.startSession();
  session.startTransaction();
  await Notification.create([{sender,recipient:viewer,type:'follow'}],{session});
  await session.abortTransaction();
  await session.endSession();
  await User.updateOne({_id:viewer},{$addToSet:{blockedUsers:sender}});
  await Notification.create({recipient:viewer,sender,type:'comment'});
  await Message.create({sender,chat:chat._id,text:'hidden'});
  // A later event is the ordering barrier for both nodes.
  await notificationService.createNotification({sender:outsider,recipient:viewer,type:'follow'});
  assert.ok(await until(() => b.count('notification')===2 && a.count('notification')===2));
  assert.equal(b.count('new_message'),4);
  assert.equal(other.events.length,0);
  await User.updateOne({_id:viewer},{$pull:{blockedUsers:sender}});
  await stop();
  const orphan = await Notification.create({sender,recipient:viewer,type:'comment',post:new Types.ObjectId()});
  const missed = await notify();
  const restarted = await start();
  const next = await attach(restarted,1);
  const response = await fetch('http://127.0.0.1:' + restarted + '/api/v1/notifications', {
    headers:{Authorization:'Bearer '+tokens[1]},
  });
  const page = (await response.json() as any).data;
  assert.ok(!page.some((n:any) => n._id===String(orphan._id)));
  assert.equal(page.filter((n:any) => n._id===String(missed?._id)).length,1);
  await notify();
  assert.ok(await until(() => next.count('notification')===1));
  const afterRestart = next.count('notification');
  assert.ok(await until(() => a.count('notification')===4));
  // A policy lookup error on the first node cannot leak data or strand
  // clients on a dead stream. The independent reader must continue normally.
  const fault = t.mock.method(notificationRepository,'forDelivery',async () => {
    throw new Error('lookup unavailable');
  }, { times: 1 });
  await notify();
  assert.ok(await until(() => a.socket.readyState===WebSocket.CLOSED && next.count('notification')===2));
  fault.mock.restore();
  assert.equal(a.count('notification'),4);
  assert.ok(await until(() => getSocketMetrics().adapterMode==='mongo-stream'));
  assert.equal(getSocketMetrics().events.relay_reset,1);
  const resumed = await attach(local,1);
  await notify();
  assert.ok(await until(() => resumed.count('notification')===1 && next.count('notification')===3));
  const client = [...io.sockets.sockets.values()].find(s=>s.rooms.has(String(viewer)))!;
  client.data.checkSession = async () => { throw new AppError({
    code:'SESSION_UNAVAILABLE',statusCode:503,message:'simulated outage',
  }); };
  await notify();
  assert.ok(await until(() => resumed.socket.readyState===WebSocket.CLOSED && next.count('notification')===4));
  assert.equal(resumed.terminal(),false,'a temporary outage must allow Socket.IO to reconnect');
  assert.equal(resumed.count('notification'),1,'no delivery without verification');
  const restored = await attach(local,1);
  await notify();
  assert.ok(await until(() => restored.count('notification')===1 && next.count('notification')===5));
  await logoutDevice(String(viewer),String(viewer));
  assert.ok(await until(() => next.socket.readyState===WebSocket.CLOSED),'idle device revocation on remote');
  assert.ok(next.terminal(),'session revocation is permanent');
  const idle = await attach(restarted,2);
  await TokenBlacklistService.add(tokens[2],300);
  assert.ok(await until(() => idle.socket.readyState===WebSocket.CLOSED),'blacklist disconnect on remote');
  t.diagnostic(JSON.stringify({missedRecovered:1,afterRestart,idleRevocations:2,relayResets:getSocketMetrics().events.relay_reset,afterReset:resumed.count('notification')}));
});

test('a socket receipt group keeps the legacy frames and verifies each local session once', async () => {
  const frames = Array.from({length:64},(_,n)=>({messageId:String(n)}));
  let checks=0, retries=0, terminals=0;
  const sent: unknown[]=[];
  const makeSocket = (unavailable: boolean) => ({
    connected:true, rooms:new Set(['author']),
    data:{async checkSession(){
      checks++;
      if (unavailable) throw new AppError({code:'SESSION_UNAVAILABLE',statusCode:503,message:'offline'});
      return {id:'author'};
    }},
    emit(event:string,frame:unknown){ assert.equal(event,'message_seen'); sent.push(frame); },
    conn:{close(){retries++;}},disconnect(){terminals++;},
  });
  const sockets = new Map([['one',makeSocket(false)],['two',makeSocket(true)]]);
  const server = {sockets:{sockets,adapter:{rooms:new Map([['author',new Set(sockets.keys())]])}}};
  const send = (input: unknown[]) => SocketService.deliverBatch(server as any,'author','message_seen',input);
  await send(frames);
  assert.deepEqual(sent,frames);
  assert.deepEqual({checks,retries,terminals},{checks:2,retries:1,terminals:0});
  await assert.rejects(send([...frames,{}]),/batch exceeds/);
  assert.equal(checks,2);
});
