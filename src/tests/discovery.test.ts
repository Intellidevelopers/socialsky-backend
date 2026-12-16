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
import logger from '../shared/logger';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('Explore preferences, privacy, creator variety and combined metadata budget', {
  skip: !uri && !process.env.CI && 'Requires disposable local replica',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  const dbName = 'test_discovery_' + randomUUID().replace(/-/g, '');
  logger.silent = true;
  await mongoose.connect(uri, { dbName });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, 'listening');
  const oid = () => new Types.ObjectId();
  const [viewer, outbound, inbound, suppressed, suspended, privateAccount, deleted, ...creators] =
    Array.from({ length: 40 }, oid);
  const all = [viewer, outbound, inbound, suppressed, suspended, privateAccount, deleted, ...creators];
  await User.collection.insertMany(all.map((_id,i) => ({
    _id, username:'author'+i, email:_id+'@example.test', isEmailVerified:true, tokenVersion:1,
    devices:[{ _id, isActivated:true }], blockedUsers: _id === outbound ? [] : _id === inbound ? [viewer] : _id === viewer ? [outbound] : [],
    privacy: { privateAccount: _id === privateAccount, profileDiscovery: _id !== suppressed },
    suspendedAt: _id === suspended ? new Date() : null, deletedAt: _id === deleted ? new Date() : null,
    contentPreferences:{ filterKeywords:['spoiler'], autoCaptions:true },
  })) as any);
  const token = jwt.sign({ id: String(viewer), sid: String(viewer), tokenVersion:1 }, env.JWT.SECRET, { expiresIn:'5m' });
  const root = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/v1';
  async function call(path: string, body?: any, expected = 200) {
    const response = await fetch(root+path, {
      headers: { Authorization:'Bearer '+token, 'Content-Type':'application/json' },
      method:body ? 'PATCH':'GET', body:body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    const raw = await response.text();
    assert.equal(response.status,expected,raw.slice(0,120));
    return { data: JSON.parse(raw).data, bytes:Buffer.byteLength(raw) };
  }
  const now = Date.now();
  const candidate = (user: Types.ObjectId, i: number, local: boolean, overrides={}) => ({
    _id:oid(), user, text: local ? 'Music #yoruba #nigeria' : 'Travel journal', hashtags: local ? ['nigeria','yoruba'] : ['travel'],
    mediaType:'video', mediaProcessingStatus:'ready', playbackUrl:'https://media.invalid/'+i+'/index.m3u8',
    mediaThumbnail:'https://media.invalid/'+i+'/thumb.jpg', isDeleted:false, visibility:'public', views:local ? 12 : 3000,
    totalWatchTimeSeconds:local ? 0 : 45000, completedViews:local ? 0 : 3000, createdAt:new Date(now - i * 60000), ...overrides,
  });
  const established = Array.from({length:32},(_,i) => candidate(creators[i%4],i,false));
  const relevant = creators.slice(4,16).map((id,i) => candidate(id,i+40,true));
  const fallback = creators.slice(16,26).map((id,i) => candidate(id,i+60,false));
  await Post.collection.insertMany([...established,...relevant,...fallback] as any);
  const path = '/posts/global/recommended?limit=20';
  const original = await call(path);
  const control = original.data.posts;
  assert.ok(original.data.currentVideo && original.data.preloadVideos.length);
  const matches = new Set(relevant.map(row=>String(row.user)));
  const distinctRelevant = (ids:string[]) => new Set(ids.filter(id=>matches.has(id))).size;
  const before = distinctRelevant(control.map((p:any)=>p.user._id));
  t.diagnostic(JSON.stringify({ priorRelevant:before, controlBytes:original.bytes, rows:control.length }));
  const settings = '/settings/content-preferences';
  const explore = '/search/explore';
  await call(settings, { exploreRegion:'Lagos' }, 400);
  await call(settings, { exploreLanguage:{value:'yo'} }, 400);
  const prefs = { exploreRegion:'west-africa', exploreLanguage:'yo' };
  await call(settings,prefs);
  const saved = (await call(settings)).data.preferences;
  assert.equal(saved.exploreLanguage,'yo');
  assert.equal(saved.exploreRegion,'west-africa');
  assert.equal(saved.autoCaptions,true);
  assert.deepEqual(saved.filterKeywords,['spoiler']);
  const compact = await call(path+'&compact=1');
  assert.deepEqual(compact.data.posts.map((p:any)=>p._id),control.map((p:any)=>p._id));
  assert.ok(!compact.data.currentVideo && !compact.data.preloadVideos);
  const tiles = await call(explore);
  const rows = tiles.data.items;
  assert.equal(rows.length,16);
  const after = distinctRelevant(rows.map((p:any)=>p.authorId));
  assert.equal(after,12);
  assert.ok(after>before);
  assert.equal(new Set(rows.map((p:any)=>p._id)).size,rows.length);
  assert.equal(new Set(rows.map((p:any)=>p.authorId)).size,rows.length);
  assert.equal(rows.filter((p:any)=>p.emerging).length,12);
  assert.equal(rows[0].text,'Music #yoruba #nigeria');
  assert.ok(!JSON.stringify(rows).includes('m3u8'));
  t.diagnostic(JSON.stringify({ newRelevant:after, compactBytes:compact.bytes, exploreBytes:tiles.bytes,
    combinedBytes:compact.bytes+tiles.bytes, rows:rows.length }));
  assert.ok(compact.bytes + tiles.bytes <= original.bytes);
  await Post.collection.insertMany([
    ...[viewer, outbound, inbound, suppressed, suspended, privateAccount, deleted].map((user,i)=>candidate(user,-i,true)),
    ...[{isDeleted:true},{visibility:'friends'},{visibility:'private'},{notInterestedBy:[viewer]},
      {mediaProcessingStatus:'queued'},{mediaProcessingStatus:'failed'},{playbackUrl:null},{text:'A SPOILER here'}]
      .map((override,i)=>candidate(creators[26+i%6],-i,true,override)),
  ] as any);
  const ids = new Set([...established,...relevant,...fallback].map(row=>String(row._id)));
  const safe = (await call(explore)).data.items;
  assert.equal(safe.length,16);
  assert.ok(safe.every((p:any)=>ids.has(p._id)));
  await User.updateOne({_id:relevant[0].user},{$set:{'privacy.profileDiscovery':false}});
  await Post.updateOne({_id:relevant[1]._id},{$set:{isDeleted:true}});
  const refreshed = (await call(explore)).data.items;
  assert.ok(!refreshed.some((p:any)=>p._id===String(relevant[0]._id)||p._id===String(relevant[1]._id)));
  await call(settings,{exploreRegion:null,exploreLanguage:null});
  assert.equal((await call(settings)).data.preferences.exploreRegion,null);
  assert.equal((await call(settings)).data.preferences.exploreLanguage,null);
  assert.ok((await call(explore)).data.items.length);
  await Post.updateMany({},{$set:{isDeleted:true}});
  assert.deepEqual((await call(explore)).data.items,[]);
  // Independent choices. A recent global post wins with both disabled, a
  // preferred hashtag wins otherwise, even when the match is less recent.
  const global = candidate(creators[0],1,false,{views:5});
  const region = candidate(creators[1],2,false,{hashtags:['nigeria'],views:5});
  const language = candidate(creators[2],3,false,{hashtags:['yoruba'],views:5});
  await Post.collection.insertMany([global,region,language] as any);
  const first = async () => (await call(explore)).data.items[0]._id;
  assert.equal(await first(),String(global._id));
  await call(settings,{exploreRegion:'west-africa'});
  assert.equal(await first(),String(region._id));
  await call(settings,{exploreRegion:null,exploreLanguage:'yo'});
  assert.equal(await first(),String(language._id));
  await call(settings,{exploreLanguage:null});
  await Post.updateOne({_id:global._id},{$set:{views:300}});
  assert.equal(await first(),String(region._id));
  await Post.updateMany({ _id:{ $in:[region._id,language._id] } },{$set:{isDeleted:true}});
  assert.equal(await first(),String(global._id));
  const full = 'https://media.invalid/original.jpg';
  const photo = candidate(creators[3],9,false,{
    mediaType:'image', mediaUrl:full, mediaThumbnail:full, playbackUrl:null, text:'',
  });
  await Post.collection.insertOne(photo as any);
  const gallery = (await call(explore)).data.items;
  assert.ok(gallery.some((row:any)=>row._id===String(photo._id)));
  assert.ok(!JSON.stringify(gallery).includes('original.jpg'));
  const posted = 'https://media.invalid/post.webp';
  await Post.updateOne({_id:photo._id},{$set:{media:[{ url:posted }],mediaThumbnail:null}});
  const image = async () => (await call(explore)).data.items.find((item:any)=>item._id===String(photo._id));
  assert.equal((await image()).thumbnail,posted);
  await Post.updateOne({_id:photo._id},{$set:{'thumbnails.small':'https://media.invalid/small.webp'}});
  assert.equal((await image()).thumbnail,'https://media.invalid/small.webp');
});
