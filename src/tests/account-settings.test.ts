import assert from 'node:assert/strict';
import { once } from 'node:events';
import { AddressInfo } from 'node:net';
import test from 'node:test';
import mongoose, { Types } from 'mongoose';
import jwt from 'jsonwebtoken';
import app from '../app';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';
import Post from '../modules/posts/posts.schema';
import { Wallet, WalletTransaction } from '../modules/wallet/wallet.schema';
import { AdvertiserAccount } from '../modules/ads/advertiser/advertiser.schema';
import { AdCampaign } from '../modules/ads/campaigns/campaigns.schema';
import { TokenBlacklistService } from '../shared/services/token-blacklist.service';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('owner settings, privacy, publishing and read-only records', {
  skip: !uri && !process.env.CI && 'Requires a disposable replica',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  const oid = () => new Types.ObjectId();
  const dbName = 'test_account_settings_' + oid();
  await mongoose.connect(uri, { dbName });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/v1';
  const owner = oid(), stranger = oid();
  const tokens = [owner, stranger].map(id => jwt.sign({ id, sid:id, tokenVersion:1 }, env.JWT.SECRET, {expiresIn:'5m'}));
  await User.collection.insertMany([owner, stranger].map((id,i) => ({
    _id:id, username:'user'+i, email:i+'@example.test', isEmailVerified:true, tokenVersion:1, password:'never-send',
    devices:[{ _id:id, isActivated:true }], location:{country:'Nigeria',state:'Lagos'},
  })) as any);
  let requests = 0;
  const call = async (path: string, method = 'GET', body?: unknown, expected = 200, token = tokens[0]) => {
    const res = await fetch(base + path, {
      method, headers: { 'Content-Type':'application/json', ...(token && { Authorization:'Bearer '+token }) },
      body: JSON.stringify(body), signal:AbortSignal.timeout(10000),
    });
    const json = res.headers.get('content-type')?.includes('application/json') ? await res.json() as any : { error: await res.text() };
    requests++;
    assert.equal(res.status, expected, method+' '+path+' '+JSON.stringify(json.error));
    if (path.startsWith('/settings/account') && expected === 200) assert.match(res.headers.get('cache-control') || '', /no-store/);
    return json.data;
  };
  const prefix = '/settings/account';

  await t.test('single auth check per settings read and no credential material', async () => {
    const spy = t.mock.method(TokenBlacklistService, 'has');
    for (const path of ['/privacy','/devices','/watch-history','/content-preferences','/notifications-settings','/account','/media','/family']) {
      const before = spy.mock.callCount();
      const result = await call('/settings'+path);
      assert.equal(spy.mock.callCount()-before,1,path);
      assert.ok(!JSON.stringify(result).includes('never-send'));
    }
    spy.mock.restore();
    const info = await call(prefix+'?userId='+stranger);
    assert.equal(info.id, String(owner));
    assert.equal(info.locationLabel, 'Lagos, Nigeria');
    assert.equal(info.locationListed, false);
    assert.ok(!('devices' in info));
    const publicPath = '/auth/public-profile/'+owner;
    const visit = async () => (await call(publicPath,'GET',undefined,200,tokens[1])).user;
    {
      const hidden = await visit();
      assert.equal(hidden.locationLabel, undefined);
      assert.equal(hidden.location, undefined);
    }
    await call(prefix+'/location','PATCH',{country:'Nigeria',state:'Oyo',lat:1},400);
    await call(prefix+'/location','PATCH',{country:'Nigeria',state:'Oyo',city:'Ibadan'});
    const listed = await visit();
    assert.equal(listed.locationLabel, 'Ibadan, Oyo, Nigeria');
    assert.deepEqual(listed.location, {city:'Ibadan', state:'Oyo', country:'Nigeria'});
    assert.equal((await call(prefix)).locationListed, true);
    await call(prefix+'/location','DELETE');
    {
      const hidden = await visit();
      assert.equal(hidden.locationLabel, undefined);
      assert.equal(hidden.location, undefined);
    }
    assert.equal((await call(prefix)).locationLabel, '');
    assert.equal((await call(prefix,'GET',undefined,200,tokens[1])).locationLabel, 'Lagos, Nigeria');
  });

  await t.test('default audience is durable, validated, scoped and overridden only by an explicit choice', async () => {
    const path = prefix+'/audience';
    assert.deepEqual(await call(path), {audience:'public'});
    for (const body of [{ audience:'all' }, { audience:'public', userId: stranger }, { audience:null }]) {
      await call(path,'PATCH',body,400);
    }
    assert.deepEqual(await call(path,'PATCH',{audience:'private'}), {audience:'private'});
    assert.deepEqual(await call(path), {audience:'private'});
    assert.deepEqual(await call(path,'GET',undefined,200,tokens[1]), {audience:'public'});
    const create = (visibility?:string) => call('/posts','POST',{ mediaType:'text', text:'hello', visibility },201);
    const {post} = await create();
    assert.equal(post.visibility, 'private');
    assert.equal((await create('friends')).post.visibility,'friends');
    const postPath = '/posts/'+post._id;
    await call(postPath,'PATCH',{visibility:'public'},404,tokens[1]);
    const updated = (await call(postPath,'PATCH',{visibility:'friends',allowComments:false,user:stranger})).post;
    assert.equal(updated.visibility,'friends');
    assert.equal(updated.allowComments,false);
    assert.equal(String((await Post.findById(post._id))?.user),String(owner));
    await call(postPath,'DELETE',undefined,404,tokens[1]);
    await call(postPath,'DELETE');
    assert.equal((await call(prefix+'/posts')).items.length,1);
  });

  await t.test('management pages are bounded, owner-only and omit media and private account fields', async () => {
    await Post.collection.insertMany(Array.from({length:42},(_,i) => ({
      user:i===41 ? stranger : owner, isDeleted:i===40, visibility:'private', text:'x'.repeat(300),
      mediaType:'video', thumbnails:{small:'https://media.invalid/c.webp'}, mediaUrl:'https://media.invalid/master.m3u8',storageKey:'never-send',likes:[stranger],
    })) as any);
    const first = await call(prefix+'/posts');
    const second = await call(prefix+'/posts?cursor='+first.nextCursor);
    const last = await call(prefix+'/posts?cursor='+second.nextCursor);
    assert.deepEqual([first.items.length,second.items.length,last.items.length,last.nextCursor],[20,20,1,null]);
    const posts = [...first.items,...second.items,...last.items];
    assert.equal(new Set(posts.map(post => post._id)).size,41);
    assert.equal(posts.filter(p => p.thumbnail === 'https://media.invalid/c.webp').length, 40);
    assert.ok(posts.every(p => !p.mediaUrl && (p.mediaType !== 'text' || !p.thumbnail)));
    assert.ok(posts.every(p => !p.storageKey && !p.likes && p.text.length<=140));
    await call(prefix+'/posts?cursor=no','GET',undefined,400);
    t.diagnostic(JSON.stringify({rows:first.items.length, bodyBytes:Buffer.byteLength(JSON.stringify(first))}));
  });

  await t.test('wallet and advertiser views read actual scoped records, without provisioning or exposing internal metadata', async () => {
    const path = prefix+'/balance', ads = prefix+'/ads';
    assert.deepEqual(await call(path),{wallet:null,items:[],nextCursor:null});
    assert.equal(await Wallet.countDocuments(),0);
    assert.deepEqual(await call(ads),{advertiser:null,items:[],nextCursor:null});
    const advertiserId = oid();
    await AdvertiserAccount.collection.insertOne({_id:advertiserId,userId:owner,businessName:'Test account',businessEmail:'never-send'} as any);
    await AdCampaign.collection.insertMany([advertiserId,oid()].map(id=>({advertiserId:id,name:'Trial',status:'paused',reviewNotes:'never-send'})) as any);
    await Wallet.create({user:owner,balance:12,totalEarned:15,totalSpent:3});
    await WalletTransaction.collection.insertMany([owner,stranger].map(user=>({user,amount:12,balanceAfter:12,type:'reward',metadata:{hidden:'never-send'}})) as any);
    const account = await call(path);
    assert.equal(account.wallet.balance,12);
    assert.equal(account.items.length,1);
    const campaigns = await call(ads);
    assert.equal(campaigns.items.length,1);
    assert.ok(!JSON.stringify({campaigns,account}).includes('never-send'));
    assert.equal((await call(ads,'GET',undefined,200,tokens[1])).advertiser,null);
    await call(path,'POST',{balance:1000},404);
  });

  await t.test('all account and preference paths reject logged-out users and revoked sessions', async () => {
    await User.updateOne({ _id: owner }, { $inc: {tokenVersion:1} });
    for (const path of ['/account','/account/balance','/account/posts','/account/ads','/account/audience','/notifications-settings','/devices','/watch-history','/privacy','/content-preferences','/family','/media']) {
      await call('/settings'+path,'GET',undefined,401,'');
      await call('/settings'+path,'GET',undefined,401);
    }
    await call(prefix+'/location','DELETE',undefined,401);
    await call(prefix+'/audience','PATCH',{audience:'public'},401);
  });
  t.diagnostic(JSON.stringify({requests}));
});
