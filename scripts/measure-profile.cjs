// Run from a compiled API root, using only an explicitly supplied disposable replica.
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { once } = require('node:events');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const fromRoot = createRequire(path.resolve('package.json'));

function timing(samples) {
  samples.sort((a,b)=>a-b);
  const p = n => Math.round(samples[Math.ceil(samples.length * n / 100)-1]*100)/100;
  return { p50:p(50), p95:p(95), p99:p(99) };
}

async function measure() {
  assert.equal(process.env.NODE_ENV,'test');
  const uri = process.env.KRUVIQ_TEST_MONGO_URI;
  assert.match(uri,/^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/\?replicaSet=rs0$/);
  const mongoose = fromRoot('mongoose');
  const jwt = fromRoot('jsonwebtoken');
  const app = fromRoot('./dist/app').default;
  const { env } = fromRoot('./dist/config/env');
  const { User } = fromRoot('./dist/modules/auth/auth.schema');
  const { Follow } = fromRoot('./dist/modules/follow/follow.schema');
  const Post = fromRoot('./dist/modules/posts/posts.schema').default;
  const { Story } = fromRoot('./dist/modules/story/story.schema');
  const oid = () => new mongoose.Types.ObjectId();
  const dbName='test_profile_cost_'+oid();
  await mongoose.connect(uri,{dbName, monitorCommands:true, autoCreate:false, autoIndex:false});
  const server = app.listen(0,'127.0.0.1');
  try {
    await once(server,'listening');
    const url = 'http://127.0.0.1:'+server.address().port+'/api/v1/auth/me';
    const ids = Array.from({length:4},oid);
    const tokens = ids.map(id=>jwt.sign({id:String(id),sid:String(id),tokenVersion:1},env.JWT.SECRET,{expiresIn:'10m'}));
    await User.collection.insertMany(ids.map((id,i)=>({
      _id:id, username:'user_'+i, email:i+'@example.test',isEmailVerified:true,tokenVersion:1,
      devices:[{_id:id,isActivated:true}],blockedUsers:[],
    })));
    await Promise.all([Follow.collection.createIndex({follower:1,following:1},{unique:true}),
      Follow.collection.createIndex({following:1}), Post.collection.createIndex({user:1,isDeleted:1,_id:-1}),
      Story.collection.createIndex({user:1,expiresAt:1,isDeleted:1}),
      mongoose.connection.collection('tokenblacklists').createIndex({tokenHash:1},{unique:true})]);
    const client=mongoose.connection.getClient();
    const commands={}, latency=[], dbLatency=[], serverLatency=[];
    let sample=false, bytes=0;
    client.on('commandStarted',e=>{
      if(!sample || !['find','aggregate','getMore'].includes(e.commandName)) return;
      const key=e.commandName+':'+(e.command.collection||e.command[e.commandName]);
      commands[key]=(commands[key]||0)+1;
    });
    client.on('commandSucceeded',e=>{
      if(sample && ['find','aggregate','getMore'].includes(e.commandName))dbLatency.push(e.duration);
    });
    server.prependListener('request',(_,res)=>{
      const start=performance.now();
      res.once('finish',()=>{if(sample)serverLatency.push(performance.now()-start);});
    });
    // Run the skewed fixture separately so the default P3 comparison stays reproducible.
    const skew=process.env.KRUVIQ_PROFILE_SKEW==='1';
    const run=async populated=>{
      const large=[], ordinary=[];
      const round=()=>Promise.all(tokens.map(async(token,i)=>{
        const start=performance.now();
        const res=await fetch(url,{headers:{Authorization:'Bearer '+token}, signal:AbortSignal.timeout(6000)});
        const text=await res.text();
        const {data}=JSON.parse(text);
        const elapsed=performance.now()-start;
        assert.equal(res.status,200);
        assert.equal(data.user.id,String(ids[i]));
        assert.equal(data.user.hasStories,populated && i%2===0);
        const heavy=skew && populated && i===0;
        assert.deepEqual(data.stats,heavy
          ? {followersCount:10000,followingCount:1000,likesCount:10000,isFollowing:false}
          : {followersCount:populated?i+1:0,followingCount:populated?4-i:0,likesCount:populated?120:0,isFollowing:false});
        if(sample && skew && populated)(heavy?large:ordinary).push(elapsed);
        if(sample){latency.push(elapsed);bytes+=Buffer.byteLength(text);}
      }));
      for(let i=0;i<3;i++)await round();
      sample=true;
      const startCpu=process.cpuUsage();
      for(let i=0;i<30;i++)await round();
      const cpu=process.cpuUsage(startCpu);
      sample=false;
      const commandsPerRead=Object.values(commands).reduce((a,b)=>a+b,0)/latency.length;
      const result={
        fixture:!populated?'empty':skew?'skew':'active', requests:latency.length, commands,
        commandsPerRead, bytesPerRead:bytes/latency.length, httpMs:timing(latency),
        serverMs:timing(serverLatency), commandMs:timing(dbLatency),
        nodeCpuMs:Math.round((cpu.user+cpu.system)/1000),
      };
      if(large.length){
        assert.equal(large.length,30);
        assert.equal(ordinary.length,90);
        result.largeMs=timing(large);
        result.ordinaryMs=timing(ordinary);
      }
      console.log(JSON.stringify(result));
      if(process.env.KRUVIQ_CHECK_PROFILE_BUDGET==='1'){
        assert.equal(commandsPerRead,3);
        for(const times of [result.httpMs,result.largeMs,result.ordinaryMs].filter(Boolean)){
          assert.ok(times.p50<=80 && times.p95<=200 && times.p99<=500, 'profile HTTP latency exceeds budget');
        }
      }
      latency.length=serverLatency.length=dbLatency.length=bytes=0;
      for(const key in commands) delete commands[key];
    };
    await run(false);
    await Follow.collection.insertMany(ids.flatMap((id,i)=>[
      ...Array.from({length:i+1},()=>({following:id,follower:oid()})),
      ...Array.from({length:4-i},()=>({follower:id,following:oid()}))]));
    await Post.collection.insertMany(ids.flatMap(id=>Array.from({length:65},(_,n)=>({user:id,isDeleted:n>=60,likes:[oid(),oid()]}))));
    await Story.collection.insertMany(ids.flatMap((id,i)=>Array.from({length:10},(_,n)=>({user:id,isDeleted:false,isArchived:i%2===1,expiresAt:new Date(Date.now()+600000)}))));
    if(skew){
      // Extend only the first account. Its peers keep the original active fixture.
      const user=ids[0];
      await Follow.collection.insertMany([
        ...Array.from({length:9999},()=>({following:user,follower:oid()})),
        ...Array.from({length:996},()=>({follower:user,following:oid()})),
      ]);
      await Post.collection.updateMany({user,isDeleted:false},{ $set:{likes:Array.from({length:10},oid)} });
      await Post.collection.insertMany(Array.from({length:940},()=>({user,isDeleted:false,likes:Array.from({length:10},oid)})));
      await User.collection.updateOne({_id:user},{ $set:{watchHistory:Array.from({length:1000},()=>({postId:oid()}))} });
    }
    await run(true);
  } finally {
    server.closeAllConnections();
    server.close();
    if(mongoose.connection.name===dbName)await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}
measure().catch(error=>{console.error(error);process.exitCode=1;});
