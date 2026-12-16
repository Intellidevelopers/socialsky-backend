// Deliberately outside the regular suite. Own three ephemeral loopback daemons.
// No URI or existing process is accepted. See docs/performance/RELEASE-REALTIME.md.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { mkdtempSync, mkdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { randomBytes, randomInt } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { MongoClient } = mongoose.mongo;

const host = '127.0.0.1';
async function listen(server,port=0) {
  server.listen(port, host);
  await once(server,'listening');
  return server.address().port;
}

async function replica(t, stopClient) {
  const executable = process.env.KRUVIQ_TEST_MONGOD;
  assert.ok(executable && path.isAbsolute(executable), 'Set KRUVIQ_TEST_MONGOD to a local mongod executable');
  const root = mkdtempSync(path.join(tmpdir(),'kruviq-relay-'));
  const name = 'relay_' + randomBytes(8).toString('hex');
  const nodes = [];
  t.after(async () => {
    try { await stopClient(); }
    finally {
      await Promise.all(nodes.map(async node => {
        await node.client.close();
        if (node.child.exitCode == null && !node.child.killed) node.child.kill();
        await node.exited;
      }));
      // This invocation owns only this newly-created temporary directory.
      assert.equal(path.dirname(root),path.resolve(tmpdir()));
      assert.ok(path.basename(root).startsWith('kruviq-relay-'));
      rmSync(root,{recursive:true,force:true,maxRetries:5});
    }
  });
  for (let i=0;i<3;i++) {
    const dbPath = path.join(root,String(i));
    mkdirSync(dbPath);
    let port;
    for (let attempt=0; attempt<10 && !port; attempt++) {
      const candidate=randomInt(50000,63000);
      if (nodes.some(node=>node.address===host+':'+candidate)) continue;
      const probe=createServer();
      try {
        port=await listen(probe,candidate);
        await new Promise(resolve=>probe.close(resolve));
      } catch(error) {
        if (error.code!=='EADDRINUSE') throw error;
      }
    }
    assert.ok(port);
    const address = host + ':' + port;
    const child = spawn(executable, [
      '--bind_ip',host,'--port', String(port),'--dbpath',dbPath,'--replSet',name,
      '--oplogSize','64','--wiredTigerCacheSizeGB','0.25','--logpath', path.join(dbPath,'mongo.log'),
    ],{windowsHide:true,stdio:'ignore'});
    const exited = once(child,'exit');
    const client = new MongoClient('mongodb://'+address+'/?directConnection=true',{serverSelectionTimeoutMS:30000});
    nodes.push({address,child,client,exited});
  }
  await Promise.all(nodes.map(async ({child,client})=>{
    const info = await client.db('admin').command({serverStatus:1});
    assert.equal(info.pid,child.pid);
  }));
  await nodes[0].client.db('admin').command({replSetInitiate:{
    _id:name, members:nodes.map((node,i)=>({_id:i,host:node.address})),
    settings:{electionTimeoutMillis:3000},
  }});
  // Finish initial elections before starting the API timeout budget.
  const deadline=Date.now()+30000;
  while(true){
    const state=await Promise.all(nodes.map(n=>n.client.db('admin').command({hello:1})));
    if(state.every(s=>s.isWritablePrimary || s.secondary) && state.some(s=>s.isWritablePrimary)) break;
    assert.ok(Date.now()<deadline,'replica did not become healthy');
    await delay(200);
  }
  const uri = 'mongodb://'+nodes.map(node=>node.address).join(',')+'/?replicaSet='+name;
  return {uri,nodes};
}

test('a real primary loss preserves committed delivery and revocation on the legacy wire', async t => {
  assert.equal(process.env.NODE_ENV,'test');
  const { env } = require('../src/config/env');
  const { initSocket, closeSocketAdapter } = require('../src/config/socket');
  const { User } = require('../src/modules/auth/auth.schema');
  const { Chat, Message } = require('../src/modules/chat/chat.schema');
  const { chatRepository } = require('../src/modules/chat/chat.repository');
  const { Notification } = require('../src/modules/notifications/notifications.schema');
  const { getSocketMetrics } = require('../src/shared/metrics/socket.metrics');
  const { connect,until }=require('../src/tests/realtime-wire');
  require('../src/shared/logger').default.silent=true;
  env.SOCKET.COMMITTED_RELAY=true;
  const server=createServer();
  let io, peers=[];
  const {uri,nodes}=await replica(t,async()=>{
    for (const peer of peers) peer.socket.close();
    await closeSocketAdapter();
    if (io) await io.close();
    await mongoose.disconnect();
  });
  // Match the API pool and timeouts in src/config/database.ts. The driver's
  // 30-second default also affects cleanup of an interrupted cursor.
  await mongoose.connect(uri,{dbName:'relay_drill',monitorCommands:true,autoIndex:false,
    minPoolSize:10,maxPoolSize:50,serverSelectionTimeoutMS:5000,socketTimeoutMS:45000,
  });
  const db=mongoose.connection.db;
  const counts={};
  let watches=0,resumes=0;
  mongoose.connection.getClient().on('commandFailed',({commandName,failure})=>{
    t.diagnostic(JSON.stringify({failed:commandName,code:failure.code,name:failure.name}));
  });
  mongoose.connection.getClient().on('commandStarted',({commandName,command})=>{
    if (commandName==='find') counts[command.find]=(counts[command.find]||0)+1;
    if (commandName==='aggregate' && command.pipeline?.[0]?.$changeStream) {
      watches++;
      if (command.pipeline[0].$changeStream.resumeAfter) resumes++;
      t.diagnostic(JSON.stringify({watches,options:Object.keys(command.pipeline[0].$changeStream)}));
    }
  });
  const ids=Array.from({length:3},()=>new mongoose.Types.ObjectId());
  const [author,viewer,other]=ids;
  await User.collection.insertMany(ids.map(id=>({
    _id:id,username:'relay_'+id,email:id+'@example.test',isEmailVerified:true,tokenVersion:1,
    devices:[{_id:id,isActivated:true}],blockedUsers:[],
  })));
  const chat=await Chat.create({participants:[author,viewer],requestState:'accepted'});
  const messages=await Message.insertMany(Array.from({length:20},(_,i)=>({chat:chat._id,sender:author,text:'receipt '+i})));
  const tokens=ids.map(id=>jwt.sign({id:String(id),sid:String(id),tokenVersion:1},env.JWT.SECRET,{expiresIn:'5m'}));
  io=await initSocket(server);
  const port=await listen(server);
  peers=await Promise.all([0,0,2].map(i=>connect(port,tokens[i])));
  const [a,b,unrelated]=peers;
  // A whole page marked read on one database cursor batch.
  for(const key of Object.keys(counts))delete counts[key];
  const start=performance.now();
  await chatRepository.markMessagesAsRead(chat._id,viewer,true);
  assert.ok(await until(()=>a.count('message_seen')===20 && b.count('message_seen')===20,20000));
  const elapsedMs=Math.round(performance.now()-start);
  const reads=Object.values(counts).reduce((a,b)=>a+b,0);
  t.diagnostic(JSON.stringify({reads,counts,elapsedMs}));
  assert.ok(reads<=45,'a 20-message read must avoid per-receipt fanout queries');
  for (const peer of [a,b]) {
    assert.deepEqual(new Set(peer.events.map(([,frame])=>frame.messageId)),new Set(messages.map(m=>String(m._id))));
    for (const [event,frame] of peer.events) {
      assert.equal(event,'message_seen');
      assert.deepEqual(Object.keys(frame).sort(),['chatId','messageId','seenAt','seenBy']);
      assert.equal(frame.chatId,String(chat._id));
      assert.equal(frame.seenBy,String(viewer));
    }
  }
  assert.equal(unrelated.events.length,0);
  // Force a real cursor interruption, exclusively on our own ephemeral child.
  const notify=()=>Notification.create({sender:viewer,recipient:author,type:'comment'});
  await notify();
  assert.ok(await until(()=>a.count('notification')===1 && b.count('notification')===1,10000));
  const primary=await db.admin().command({hello:1});
  const old=nodes.find(node=>node.address===primary.primary);
  assert.ok(old && old.child.pid);
  const down=performance.now();
  assert.ok(old.child.kill());
  await old.exited;
  let next;
  while(performance.now()-down<30000){
    try { next=await db.admin().command({hello:1}); } catch { /* election in progress */ }
    if(next?.isWritablePrimary && next.primary!==old.address)break;
    await delay(200);
  }
  assert.ok(next?.isWritablePrimary && next.primary!==old.address);
  const electionMs=Math.round(performance.now()-down);
  const missed=await notify();
  const delivered=await until(()=>a.count('notification')===2 && b.count('notification')===2,30000);
  t.diagnostic(JSON.stringify({electionMs,alerts:a.count('notification'),resumes}));
  assert.ok(delivered);
  const recoveredMs=Math.round(performance.now()-down);
  assert.ok(watches>=2 && resumes>=1);
  assert.ok(recoveredMs<15000,'delivery must resume within the 15s local drill budget');
  assert.equal(getSocketMetrics().events.relay_reset||0,0);
  for(const peer of [a,b]) assert.equal(peer.events.at(-1)[1]._id,String(missed._id));
  await User.updateOne({_id:author},{$inc:{tokenVersion:1}});
  assert.ok(await until(()=>a.terminal() && b.terminal(),10000));
  await notify();
  await Notification.create({sender:viewer,recipient:other,type:'comment'});
  assert.ok(await until(()=>unrelated.count('notification')===1));
  assert.equal(unrelated.events.length,1);
  assert.equal(a.count('notification')+b.count('notification'),4);
  t.diagnostic(JSON.stringify({watches,electionMs,recoveredMs,revoked:2,unauthorized:0}));
});
