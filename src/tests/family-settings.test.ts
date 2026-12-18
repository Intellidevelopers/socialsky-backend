import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import mongoose, { Types } from 'mongoose';
import jwt from 'jsonwebtoken';
import app from '../app';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';
import { Follow } from '../modules/follow/follow.schema';
import { Notification } from '../modules/notifications/notifications.schema';
import { notificationService } from '../modules/notifications/notifications.service';
import { eligiblePushTokens } from '../modules/notifications-settings/delivery-policy';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('authenticated family, time and LIVE settings', {
  skip: !uri && !process.env.CI && 'Needs a disposable replica',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/\?replicaSet=rs0$/.test(uri));
  const dbName = 'test_family_' + new Types.ObjectId();
  await mongoose.connect(uri, { dbName });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, 'listening');
  await User.init();
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/v1/settings';
  const ids = Array.from({ length: 4 }, () => new Types.ObjectId());
  await User.collection.insertMany(ids.map((id, i) => ({
    _id: id, username: 'reader' + i, email: id + '@example.test', isEmailVerified: true,
    devices: [{ _id: id, isActivated: true }], tokenVersion: 1, blockedUsers: [],
  })));
  const tokens = ids.map(id => jwt.sign({ id: String(id), sid: String(id), tokenVersion: 1 },
    env.JWT.SECRET, { expiresIn: '5m' }));
  const request = async (actor: number, path = '', body?: object, status = 200) => {
    const response = await fetch(base + (path === '/block-user' ? '' : '/family') + path, {
      method: path.startsWith('/pair/') ? 'DELETE' : body ? path ? 'POST' : 'PATCH' : 'GET',
      body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + tokens[actor], 'Content-Type': 'application/json' },
    });
    const data = await response.json() as any;
    assert.equal(response.status, status, path + ' ' + data.error?.message);
    if (status === 200 && path !== '/block-user') assert.equal(response.headers.get('cache-control'), 'private,no-store');
    return data.data;
  };
  await t.test('legacy defaults, owner scoping and strict validation', async () => {
    await request(-1, '', undefined, 401);
    const initial = await request(0);
    assert.deepEqual(initial, { dailyMinutes: 0, breakMinutes: 0, liveViewing: true, liveUpdates: true,
      pauseAll: false, creatorUpdates: true, family: null });
    await request(0, '', { dailyMinutes: -1 }, 400);
    await request(0, '', { breakMinutes: '30' }, 400);
    await request(0, '', { liveUpdates: true, family: {} }, 400);
    await request(0, '', { spentMinutes: 3 }, 400);
    await request(0, '', { dailyMinutes: 60, breakMinutes: 15 });
    assert.equal((await request(0)).dailyMinutes, 60);
    assert.deepEqual(await request(1), initial);
    assert.equal((await User.findById(ids[0]).lean())?.wellbeing, undefined);
  });
  await t.test('wellbeing features track activity per account', async () => {
    await request(-1, '/features', undefined, 401);
    const initial = await request(0, '/features');
    assert.equal(initial.badges.length, 9);
    assert.equal(initial.badges.filter((badge: any) => badge.earned).length, 0);
    await request(0, '/features/activity', { kind: 'unknown' }, 400);
    const updated = await request(0, '/features/activity', { kind: 'sound' });
    assert.equal(updated.badges.find((badge: any) => badge.id === 'sound-1').earned, true);
    assert.equal((await request(1, '/features')).badges.find((badge: any) => badge.id === 'sound-1').earned, false);
  });
  await t.test('suggestions respect profile discovery and blocking', async () => {
    await Follow.create([{ follower: ids[0], following: ids[1] }, { follower: ids[0], following: ids[2] }]);
    await User.updateOne({ _id: ids[2] }, { $set: { 'privacy.profileDiscovery': false } });
    const suggestions = await request(0, '/suggestions');
    assert.deepEqual(suggestions.map((row: any) => row.id), [String(ids[1])]);
    await User.updateOne({ _id: ids[1] }, { $addToSet: { blockedUsers: ids[0] } });
    assert.deepEqual(await request(0, '/suggestions'), []);
    await User.updateOne({ _id: ids[1] }, { $pull: { blockedUsers: ids[0] } });
    await User.updateOne({ _id: ids[2] }, { $unset: { 'privacy.profileDiscovery': 1 } });
  });
  await t.test('direct family invitations and changes require recipient and teen approval', async () => {
    await request(0, '/relationships', { targetId: String(ids[1]), role: 'guardian' });
    await request(0, '/relationships', { targetId: String(ids[2]), role: 'guardian' });
    const outgoing = await request(0, '/relationships');
    assert.equal(outgoing.length, 2);
    const first = outgoing.find((pair: any) => pair.peer.id === String(ids[1]));
    const second = outgoing.find((pair: any) => pair.peer.id === String(ids[2]));
    assert.ok(await Notification.exists({ recipient: ids[1], sender: ids[0], type: 'family_pairing' }));
    await request(2, '/relationships/' + first.id + '/accept', {}, 404);
    await request(0, '/relationships/' + first.id + '/proposals', { dailyMinutes: 45 }, 404);
    await request(1, '/relationships/' + first.id + '/accept', {});
    await request(2, '/relationships/' + second.id + '/accept', {});
    const proposed = await request(0, '/relationships/' + first.id + '/proposals', { dailyMinutes: 45, privateAccount: true });
    const proposal = proposed.find((pair: any) => pair.id === first.id).proposal;
    assert.notEqual((await User.findById(ids[1]).select('wellbeing').lean())?.wellbeing?.dailyMinutes, 45);
    await request(0, '/relationships/' + first.id + '/decide', { proposalId: proposal.id, approve: true }, 404);
    await request(1, '/relationships/' + first.id + '/decide', { proposalId: proposal.id, approve: true });
    const updated = await User.findById(ids[1]).select('wellbeing privacy').lean();
    assert.equal(updated?.wellbeing?.dailyMinutes, 45);
    assert.equal(updated?.privacy?.privateAccount, true);
    await request(1, '/relationships/' + first.id + '/decide', { proposalId: proposal.id, approve: true }, 404);
    await User.updateOne({ _id: ids[1] }, { $set: { 'privacy.privateAccount': false }, $unset: { 'wellbeing.dailyMinutes': 1 } });
    await fetch(base + '/family/relationships/' + first.id, { method: 'DELETE', headers: { Authorization: 'Bearer ' + tokens[0] } });
    await fetch(base + '/family/relationships/' + second.id, { method: 'DELETE', headers: { Authorization: 'Bearer ' + tokens[0] } });
  });
  await t.test('LIVE delivery is independently suppressed and the worker checks latest settings', async () => {
    const [recipient, sender] = ids;
    const changes = await request(0, '', { liveUpdates: false, liveViewing: false });
    assert.equal(changes.liveViewing, false);
    assert.equal(changes.breakMinutes, 15);
    await notificationService.createNotification({ recipient, sender, type: 'live_started' });
    assert.equal(await Notification.countDocuments({ recipient }), 0);
    await User.updateOne({ _id: recipient }, { $set: { pushToken: 'token' } });
    const data = { type: 'live_started', recipientId: String(recipient), senderId: String(sender) };
    const job = { pushTokens: ['token'], title: 'alert', body: 'body', data };
    assert.deepEqual(await eligiblePushTokens(job), []);
    assert.deepEqual(await eligiblePushTokens({ ...job, data: { ...data, type: 'new_post' } }), ['token']);
    await request(0, '', { liveUpdates: true, liveViewing: true });
    assert.deepEqual(await eligiblePushTokens(job), ['token']);
  });
  await t.test('single-use invitation, bilateral consent, matching identities and withdrawal', async () => {
    const { code, family: initial } = await request(0, '/invites', { minutes: 45 });
    assert.equal(code.length, 32);
    assert.equal(initial.state, 'invite');
    assert.ok(!JSON.stringify(await User.collection.findOne({ _id: ids[0] })).includes(code));
    assert.ok(!JSON.stringify(await request(0)).includes('digest'));
    await request(0, '/preview', { code }, 404);
    await request(1, '/preview', { code: code.slice(0, 20) }, 400);
    const preview = await request(1, '/preview', { code });
    assert.deepEqual(Object.keys(preview).sort(), ['expiresAt', 'minutes', 'username']);
    assert.equal(preview.username, 'reader0');
    await request(1, '/requests', { code, username: 'changed' }, 409);
    const waiting = (await request(1, '/requests', { code, username: preview.username })).family;
    await request(2, '/requests', { code, username: preview.username }, 404);
    assert.equal(waiting.state, 'waiting');
    assert.equal((await request(0)).family.state, 'request');
    await request(0, '/pair/' + initial.id, undefined, 409);
    const approval = { id: waiting.id, username: 'reader1' };
    await request(1, '/accept', approval, 409);
    await request(2, '/accept', approval, 409);
    await request(0, '/accept', { ...approval, username: 'reader2' }, 409);
    const saved = await request(0, '/accept', approval);
    assert.equal(saved.family.state, 'paired');
    const other = await request(1);
    assert.equal(other.family.state, 'paired');
    assert.equal(other.family.minutes, 45);
    assert.equal(other.dailyMinutes, 0);
    await request(1, '/invites', { minutes: 30 }, 409);
    await request(2, '/pair/' + waiting.id, undefined, 409);
    await request(1, '/pair/' + waiting.id);
    assert.equal((await request(0)).family, null);
    assert.equal((await request(1)).family, null);
    assert.equal((await request(0)).dailyMinutes, 60);
  });
  await t.test('expired codes fail, pending pairs can be withdrawn and blocking disconnects both accounts', async () => {
    let { code } = await request(0, '/invites', { minutes: 60 });
    await User.updateOne({ _id: ids[0] }, { $set: { 'wellbeing.pair.expiresAt': new Date(0) } });
    await request(1, '/preview', { code }, 404);
    assert.equal((await request(0)).family, null);
    code = (await request(0, '/invites', { minutes: 60 })).code;
    const waiting = (await request(1, '/requests', { code, username: 'reader0' })).family;
    await request(1, '/pair/' + waiting.id);
    assert.equal((await request(0)).family, null);
    code = (await request(0, '/invites', { minutes: 60 })).code;
    const { family } = await request(1, '/requests', { code, username: 'reader0' });
    await request(0, '/accept', { id: family.id, username: 'reader1' });
    await request(1, '/block-user', { targetUserId: String(ids[0]) });
    assert.equal((await request(0)).family, null);
    assert.equal((await request(1)).family, null);
    code = (await request(0, '/invites', { minutes: 30 })).code;
    await request(1, '/preview', { code }, 404);
    await request(1, '/requests', { code, username: 'reader0' }, 404);
  });
  await t.test('concurrent recipients cannot consume the same code twice', async () => {
    const { code } = await request(1, '/invites', { minutes: 60 });
    const responses = await Promise.all([2, 3].map(actor => fetch(base + '/family/requests', {
      method: 'POST', body: JSON.stringify({ code, username: 'reader1' }),
      headers: { Authorization: 'Bearer ' + tokens[actor], 'Content-Type': 'application/json' },
    })));
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 404]);
    await Promise.all(responses.map(r => r.text()));
    assert.equal(await User.countDocuments({ 'wellbeing.pair.state': 'waiting' }), 1);
  });
});
