import assert from 'node:assert/strict';
import { once } from 'node:events';
import { AddressInfo } from 'node:net';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import app from '../app';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('media preferences are private, validated, atomic and share existing mute and caption fields', {
  skip: !uri && !process.env.CI && 'Requires a disposable local replica',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/\?replicaSet=rs0$/.test(uri));
  const dbName = 'test_media_' + new Types.ObjectId();
  await mongoose.connect(uri, { dbName, autoIndex: false });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/v1/settings/';
  const ids = [new Types.ObjectId(), new Types.ObjectId()];
  const tokens = ids.map(id => jwt.sign({ id, sid: id, tokenVersion: 1 }, env.JWT.SECRET, { expiresIn:'5m' }));
  await User.collection.insertMany(ids.map(id => ({
    _id: id, email: id + '@example.test', username: 'test' + id, tokenVersion: 1,
    isEmailVerified: true, devices: [{ _id: id, isActivated: true }],
    contentPreferences: { filterKeywords: ['private keyword'] },
  } as any)));
  const request = async (account: number, expected: number, body?: unknown, route='media') => {
    const res = await fetch(base + route, {
      method: body === undefined ? 'GET' : 'PATCH',
      headers: {'Content-Type':'application/json', Authorization:'Bearer ' + tokens[account]},
      body: JSON.stringify(body), signal: AbortSignal.timeout(6000),
    });
    assert.equal(res.status, expected);
    if (expected === 200 && route === 'media') assert.match(res.headers.get('cache-control')!, /no-store/);
    return (await res.json() as any).data;
  };
  const initial = { playbackRate:1, musicVolume:1, playPostMusic:true, dataSaver:false,
    autoCaptions:true, muteOnOpen:false, highContrast:false, largeText:false };
  await request(2,401);
  assert.deepEqual(await request(0,200),initial);
  for (const patch of [{}, [], { playbackRate:0 }, { musicVolume:'0.25' }, { dataSaver:1 }, { muteOnOpen:'true' },
    { highContrast:true, userId:String(ids[1]) }, { 'dataSaver.x':true }, { $set:{ dataSaver:true } }]) {
    await request(0,400,patch);
  }
  assert.deepEqual(await request(0,200),initial);
  await Promise.all([request(0,200,{musicVolume:0.25, playbackRate:1.25, muteOnOpen:true, playPostMusic:false}),
    request(0,200,{dataSaver:true, highContrast:true, largeText:true, autoCaptions:false})]);
  const saved = { playbackRate:1.25, musicVolume:0.25, playPostMusic:false, dataSaver:true,
    highContrast:true, largeText:true, muteOnOpen:true, autoCaptions:false };
  assert.deepEqual(await request(0,200),saved);
  const other = await request(0,200,undefined,'content-preferences');
  assert.equal(other.preferences.muteOnOpen,true);
  assert.deepEqual(other.preferences.filterKeywords,['private keyword']);
  await request(0,200,{muteOnOpen:false},'content-preferences');
  assert.deepEqual(await request(0,200),{...saved,muteOnOpen:false});
  assert.deepEqual(await request(1,200),initial);
  await User.updateOne({_id: ids[0]},{$inc:{tokenVersion:1}});
  await request(0,401,{musicVolume:1});
});
