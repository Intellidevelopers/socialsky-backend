import assert from 'node:assert/strict';
import { once } from 'node:events';
import { AddressInfo } from 'node:net';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import app from '../app';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';
import { ownProfileQuery } from '../modules/auth/auth.repository';
import { Follow } from '../modules/follow/follow.schema';
import Post from '../modules/posts/posts.schema';
import { Story } from '../modules/story/story.schema';
import { TokenBlacklistService } from '../shared/services/token-blacklist.service';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('the two private profile aliases read current stats in three commands without stale sessions', {
  skip: !uri && !process.env.CI && 'Requires a disposable local replica',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/\?replicaSet=rs0$/.test(uri));
  const oid = () => new Types.ObjectId();
  const dbName = 'test_own_profile_' + oid();
  await mongoose.connect(uri, { dbName, monitorCommands: true });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/v1';
  await Promise.all([User.init(), Follow.init(), Story.init(), Post.init()]);
  const owner = oid(), other = oid(), sid = oid();
  // A pre-versioned profile with default location and a legacy secondary link.
  await User.collection.insertOne({ _id: owner, username: 'owner', email: 'owner@example.test', isEmailVerified: true,
    devices: [{ _id: sid, isActivated: true }], link2: 'legacy', watchHistory: [{ postId: other }],
    pushToken: 'sensitive', password: 'sensitive' } as any);
  const token = jwt.sign({ id:String(owner), sid:String(sid), tokenVersion:1 }, env.JWT.SECRET, {expiresIn:'5m'});
  const commands: string[] = [];
  mongoose.connection.getClient().on('commandStarted', event => {
    if (event.commandName === 'find' || event.commandName === 'aggregate' || event.commandName === 'getMore') {
      commands.push(event.commandName + ':' + (event.command.collection || event.command[event.commandName]));
    }
  });
  const read = async (alias: string, status = 200) => {
    commands.length = 0;
    const result = await fetch(base + '/' + alias + '/me', { headers: { Authorization: 'Bearer '+token } });
    const body = await result.json() as any;
    assert.equal(result.status, status);
    if (status === 200) {
      assert.deepEqual(commands.sort(), ['aggregate:users', 'find:tokenblacklists', 'find:users']);
      assert.equal(body.data.user._id, String(owner));
      assert.equal(body.data.user.link1, 'legacy');
      assert.equal(body.data.user.profilePhoto, null);
      assert.deepEqual(body.data.user.interests, []);
      for (const field of ['devices','password','staffCapabilities','watchHistory','pushToken','tokenVersion']) {
        assert.ok(!(field in body.data.user));
      }
    } else {
      assert.ok(!commands.includes('aggregate:users'));
      assert.ok(!body.data);
    }
    return body.data;
  };
  const empty = await read('auth');
  assert.deepEqual(empty.stats, { followersCount:0, followingCount:0, likesCount:0, isFollowing:false });
  assert.equal(empty.user.hasStories, false);
  await Follow.collection.insertMany([{ following:owner, follower:other },{ follower:owner, following:oid() },
    { follower:owner, following:oid() }]);
  await Post.collection.insertMany([{user:owner, isDeleted:false, likes:[oid(),oid()]},
    {user:owner,isDeleted:false}, {user:other,isDeleted:false,likes:[oid()]}, {user:owner,isDeleted:true,likes:[oid()]}] as any);
  const future = new Date(Date.now()+600000);
  await Story.collection.insertMany([
    {user:owner, expiresAt:future, isDeleted:true, isArchived:false},
    {user:owner, expiresAt:future, isDeleted:false, isArchived:true},
    {user:owner, expiresAt:new Date(0), isDeleted:false, isArchived:false},
    {user:other, expiresAt:future, isDeleted:false, isArchived:false},
  ] as any);
  const current = await read('users');
  assert.deepEqual(current.stats, { followersCount:1, followingCount:2, likesCount:2, isFollowing:false });
  assert.equal(current.user.hasStories, false);
  await Story.collection.insertMany(Array.from({length:100},()=>({
    user:owner, expiresAt:future, isDeleted:false, isArchived:false,
  })) as any);
  assert.equal((await read('auth')).user.hasStories, true);
  const plan = await ownProfileQuery(owner).explain('executionStats') as any;
  const lookups = plan.stages.filter((stage:any)=>stage.$lookup);
  assert.equal(lookups.length,4);
  for (const lookup of lookups) {
    assert.equal(lookup.collectionScans,0);
    assert.ok(lookup.indexesUsed.length);
  }
  const story = lookups.find((stage:any)=>stage.$lookup.as==='story');
  assert.ok(story.totalDocsExamined < 10, 'avoid counting all 100 active stories');
  t.diagnostic(JSON.stringify({commands:3, indexedLookups:lookups.length, storiesExamined:story.totalDocsExamined}));
  await User.updateOne({_id:owner},{$set:{'devices.0.isActivated':false}});
  await read('users',403);
  await User.updateOne({_id:owner},{$set:{'devices.0.isActivated':true,tokenVersion:2}});
  await read('auth',401);
  await User.updateOne({_id:owner},{$set:{tokenVersion:1}});
  await TokenBlacklistService.add(token, 60);
  await read('auth',401);
});
