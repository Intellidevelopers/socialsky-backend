import { pilotCost } from '../modules/live-analytics/pilot-cost';
import { once } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import express from 'express';
import { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';
import { createLivePilot } from '../modules/livestream/live-pilot';
import { LiveStream } from '../modules/livestream/livestream.schema';
import { LiveComment } from '../modules/live-chat/live-chat.schema';
import { LiveAnalytics } from '../modules/live-analytics/live-analytics.schema';
import { LiveModeration } from '../modules/live-moderation/live-moderation.schema';
import { TokenBlacklistService } from '../shared/services/token-blacklist.service';
import { LiveKitService } from '../shared/services/livekit.service';
import { normalizeError } from '../shared/errors/app-error';

const options = { URL: 'wss://transport.invalid', API_KEY: 'fixture-key', API_SECRET: 'fixture-'.repeat(6) };
const verify = (token: string) => jwt.verify(token, options.API_SECRET, {
  issuer: options.API_KEY, algorithms: ['HS256'],
}) as jwt.JwtPayload;
const uri = process.env.KRUVIQ_TEST_MONGO_URI;

test('missing media configuration fails closed and provider errors never return response bodies', async () => {
  let calls = 0;
  const transport: typeof fetch = async () => { calls++; return new Response('private-provider-error', { status: 404 }); };
  const missing = new LiveKitService({ ...options, API_SECRET: '' }, transport);
  await assert.rejects(missing.createRoom('demo'), /Media provider unavailable/);
  assert.throws(() => missing.generateHostToken({ roomName: 'fixture', identity: 'user' }));
  assert.throws(() => new LiveKitService({ ...options, URL: 'ws://transport.invalid' }).serverUrl);
  assert.equal(calls, 0);
  await assert.rejects(new LiveKitService(options, transport).deleteRoom('demo'), /Media provider unavailable/);
  assert.equal(calls, 1);
});

test('closed LIVE cohort, two API nodes and a simulated LiveKit control plane', {
  skip: !uri && !process.env.CI && 'Requires an isolated local MongoDB replica',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  const dbName = 'test_live_pilot_' + new Types.ObjectId();
  await mongoose.connect(uri, { dbName });
  const servers: ReturnType<express.Express['listen']>[] = [];
  t.after(async () => {
    for (const server of servers) { server.closeAllConnections(); server.close(); }
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Promise.all([User.init(), LiveStream.init(), LiveComment.init(), LiveModeration.init(), LiveAnalytics.init()]);
  const ids = Array.from({ length: 6 }, () => new Types.ObjectId());
  const [hostId, one, two, brief, blocked, outsider] = ids.map(String);
  const tokens = new Map(ids.map(id => [String(id), jwt.sign({ id: String(id), sid: String(id), tokenVersion: 1 },
    env.JWT.SECRET, { expiresIn: '5m' })]));
  await User.collection.insertMany(ids.map(id => ({
    _id: id, username: 'test_' + id, email: id + '@example.test', isEmailVerified: true,
    tokenVersion: 1, devices: [{ _id: id, isActivated: true }], blockedUsers: [],
  })));
  const sid = 'RM_test';
  let live = false;
  let room = '';
  let breakNext = 'CreateRoom';
  const present = new Set<string>();
  const removed = new Set<string>();
  const transport: typeof fetch = async (url, request) => {
    assert.equal(request?.method, 'POST');
    assert.equal(request?.redirect, 'error');
    assert.ok(request.signal);
    const { video, exp, iat } = verify(new Headers(request.headers).get('Authorization')!.slice(7));
    assert.equal(exp! - iat!, 30);
    const args = JSON.parse(String(request.body));
    assert.ok(String(url).startsWith('https://transport.invalid/twirp/livekit.RoomService/'));
    const method = String(url).split('/').pop();
    if (method === 'CreateRoom' || method === 'DeleteRoom') assert.deepEqual(video, { roomCreate: true });
    else assert.deepEqual(video, { room, roomAdmin: true });
    if (breakNext === method) { breakNext = ''; throw new Error('provider outage'); }
    if (method === 'CreateRoom') {
      assert.equal(args.maxParticipants, 26);
      if (room && live) assert.equal(args.name, room);
      room = args.name;
      live = true;
      return Response.json({ name: room, sid });
    }
    assert.equal(args.room, room);
    if (!live) return Response.json({ code: 'not_found' }, { status: 404 });
    if (method === 'RemoveParticipant') {
      removed.add(args.identity);
      return present.delete(args.identity) ? Response.json({}) : Response.json({ code: 'not_found' }, { status: 404 });
    }
    if (method === 'DeleteRoom') {
      present.clear();
      live = false;
      return Response.json({});
    }
    assert.equal(method, 'ListParticipants');
    return Response.json({ participants: [...present].map(identity => ({ identity, state: 'ACTIVE' })) });
  };
  const media = new LiveKitService(options, transport);
  const cohort = { hostId, viewerIds: [one, two, brief, blocked], media };
  await assert.rejects(createLivePilot({ ...cohort, viewerIds: [hostId] }));
  await assert.rejects(createLivePilot({ ...cohort, viewerIds: [] }));
  const listen = async () => {
    const app = express();
    app.use(express.json());
    app.use('/live', await createLivePilot(cohort));
    const errors: express.ErrorRequestHandler = (err, _req, res, _next) => {
      const error = normalizeError(err);
      res.status(error.statusCode).json({ code: error.code });
    };
    app.use(errors);
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await once(server, 'listening');
    return 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/live/';
  };
  const nodes = [await listen(), await listen()];
  const send = async (actor: string, path: string, body = {}, status = 200, node = 0) => {
    const response = await fetch(nodes[node] + path, { method: 'POST', headers: {
      'Content-Type': 'application/json', Authorization: 'Bearer ' + tokens.get(actor),
    }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    const data = await response.json() as any;
    assert.equal(response.status, status, path + ' ' + String(data.code));
    if (status === 200) {
      assert.equal(response.headers.get('cache-control'), 'private,no-store');
      assert.equal(data.success, true);
    }
    return data.data;
  };
  const event = async (identity: string, forge = false, event = 'participant_joined', roomSid = sid) => {
    const body = JSON.stringify({ event, room: { name: room, sid: roomSid }, participant: { identity } });
    const sha256 = createHash('sha256').update(body).digest('base64');
    const token = jwt.sign({ sha256 }, options.API_SECRET, { issuer: options.API_KEY, expiresIn: 30 });
    return (await fetch(nodes[1] + 'events', { method: 'POST', headers: {
      'Content-Type': 'application/webhook+json', Authorization: token,
    }, body: forge ? body + ' ' : body })).status;
  };

  await send('', 'start', { title: 'Private pilot' }, 401);
  await send(outsider, 'start', { title: 'Private pilot' }, 404);
  await send(one, 'start', { title: 'Private pilot' }, 403);
  await send(hostId, 'start', { title: '  ' }, 400);
  await send(hostId, 'start', { title: 'Private pilot' }, 503);
  assert.equal(await LiveStream.countDocuments({ status: 'live' }), 0);
  const host = await send(hostId, 'start', { title: 'Private pilot', isRecorded: true });
  const id = host.streamId;
  const again = await send(hostId, 'start', { title: 'Retry' }, 200, 1);
  assert.equal(again.streamId, id);
  assert.equal(room, 'pilot-' + id);
  assert.equal(await LiveStream.countDocuments(), 1);
  assert.equal((await LiveStream.findById(id))?.isRecorded, false);
  const hostGrant = verify(host.token);
  assert.deepEqual(hostGrant.video.canPublishSources, ['camera', 'microphone']);
  assert.equal(hostGrant.video.canPublish, true);
  assert.equal(hostGrant.video.roomAdmin, false);
  assert.equal(hostGrant.video.canPublishData, false);
  assert.equal(hostGrant.sub, hostId);
  present.add(hostId);
  const act = (viewer: string, action: string, body = {}, status = 200, node = 0) =>
    send(viewer, id + '/' + action, body, status, node);
  await act(outsider, 'join', {}, 404);
  await act(one, 'sync', {}, 404);
  await User.updateOne({ _id: ids[0] }, { $addToSet: { blockedUsers: ids[4] } });
  await act(blocked, 'join', {}, 404);
  await User.updateOne({ _id: one }, { $set: { 'wellbeing.liveViewing': false } });
  await act(one, 'join', {}, 404);
  await User.updateOne({ _id: one }, { $set: { 'wellbeing.liveViewing': true } });
  const viewer = await act(one, 'join', { role: 'host', hostId: one, room: 'arbitrary', canPublish: true });
  const grants = verify(viewer.token);
  assert.equal(grants.sub, one);
  assert.equal(grants.exp! - grants.iat!, 90);
  assert.equal(grants.video.room, room);
  assert.equal(viewer.hostId, hostId);
  assert.equal(viewer.role, 'viewer');
  assert.equal(viewer.serverUrl, options.URL);
  assert.equal(viewer.transportHost, 'transport.invalid');
  assert.deepEqual([grants.video.canPublish, grants.video.canPublishData, grants.video.roomAdmin,
    grants.video.roomCreate, grants.video.canSubscribe], [false, false, false, false, true]);
  await act(two, 'join');
  await act(brief, 'join');
  await act(one, 'comments', { message: 'Not connected' }, 403);
  assert.equal((await act(hostId, 'sync')).uniqueViewers, 0);
  assert.equal(await event(brief, true), 401);
  assert.equal(await event(brief, false, 'participant_joined', 'other-room'), 204);
  present.add(one);
  present.add(two);
  const before = await act(one, 'sync', {}, 200, 1);
  assert.deepEqual([before.viewerCount, before.peakViewerCount, before.uniqueViewers], [2, 2, 2]);
  await act(one, 'leave');
  assert.equal((await act(hostId, 'sync')).viewerCount, 1);
  const reconnect = await act(one, 'join', {}, 200, 1);
  assert.notEqual(reconnect.token, viewer.token);
  present.add(one);
  assert.equal((await act(two, 'sync')).uniqueViewers, 2);
  assert.equal(await event(one), 204);
  assert.equal(await event(brief), 204);
  assert.equal(await event(brief), 204);
  assert.equal((await act(two, 'sync')).uniqueViewers, 3);
  await act(one, 'end', {}, 403);
  await act(one, 'moderation', { userId: two, action: 'ban' }, 403);
  const chat = await act(one, 'comments', { message: ' Hello ' });
  assert.equal(chat.message, 'Hello');
  assert.deepEqual((await act(two, 'sync')).comments, [chat]);
  await act(hostId, 'moderation', { userId: one, action: 'mute' });
  await act(one, 'comments', { message: 'muted' }, 403, 1);
  assert.equal((await act(one, 'sync')).muted, true);
  await act(hostId, 'moderation', { userId: one, action: 'unmute' });
  await act(one, 'comments', { message: 'accepted' });
  breakNext = 'RemoveParticipant';
  await act(hostId, 'moderation', { userId: one, action: 'ban' }, 503);
  await act(one, 'join', {}, 404, 1);
  await act(one, 'sync', {}, 404);
  await act(one, 'comments', { message: 'banned' }, 404);
  await act(hostId, 'moderation', { userId: one, action: 'ban' });
  assert.ok(removed.has(one));
  const moderated = await act(two, 'sync');
  assert.deepEqual(moderated.comments, []);
  assert.equal(moderated.viewerCount, 1);
  await User.updateOne({ _id: ids[2] }, { $addToSet: { blockedUsers: ids[0] } });
  await act(two, 'join', {}, 404);
  assert.equal((await act(hostId, 'sync')).viewerCount, 0);
  assert.ok(removed.has(two));
  await LiveStream.updateOne({ _id: id }, { startedAt: new Date(Date.now() - 75_000) });
  breakNext = 'DeleteRoom';
  await act(hostId, 'end', {}, 503);
  await act(brief, 'join', {}, 404);
  const ended = await act(hostId, 'end', {}, 200, 1);
  assert.equal(ended.status, 'ended');
  assert.ok(ended.durationSeconds >= 75);
  assert.equal(live, false);
  assert.deepEqual(await act(hostId, 'end'), ended);
  assert.deepEqual(await act(brief, 'sync'), ended);
  const records = await LiveAnalytics.find({ stream: id }).lean();
  assert.equal(records.length, 1);
  const [stats] = records;
  assert.deepEqual([stats.uniqueViewers, stats.viewerCount, stats.peakViewers, stats.totalComments], [3, 0, 2, 2]);
  assert.equal(stats.duration, ended.durationSeconds);
  await act(brief, 'join', {}, 404);
  await act(hostId, 'comments', { message: 'late' }, 403);
  const next = await send(hostId, 'start', { title: 'Next broadcast' });
  assert.notEqual(next.streamId, id);
  assert.equal(await event(hostId, false, 'room_finished'), 204);
  assert.equal((await send(hostId, next.streamId + '/sync')).status, 'ended');
  live = false;
  const absent = await send(hostId, 'start', { title: 'Disconnect' });
  const sync = () => send(brief, absent.streamId + '/sync');
  await send(brief, absent.streamId + '/join');
  present.add(brief);
  assert.equal((await sync()).status, 'live');
  present.add(hostId);
  assert.equal((await sync()).status, 'live');
  assert.equal((await LiveStream.findById(absent.streamId))?.pilot?.hostMissingAt, null);
  present.delete(hostId);
  await LiveStream.updateOne({ _id: absent.streamId }, { 'pilot.hostMissingAt': new Date(Date.now() - 91_000) });
  assert.equal((await sync()).status, 'ended');
  assert.equal(live, false);
  const final = await send(hostId, 'start', { title: 'Provider timeout' });
  breakNext = 'ListParticipants';
  await send(hostId, final.streamId + '/end', {}, 503);
  assert.equal(live, false);
  assert.equal((await send(hostId, final.streamId + '/end')).status, 'ended');
  const revoked = await send(hostId, 'start', { title: 'Session revocation' });
  const action = (person:string,path:string) => send(person, revoked.streamId + '/' + path, {}, 200, 1);
  present.add(hostId);
  for (const actor of [one, brief]) {
    await action(actor,'join');
    present.add(actor);
  }
  assert.equal((await action(hostId,'sync')).viewerCount,2);
  const stored = JSON.stringify(await LiveStream.findById(revoked.streamId).select('+pilot.sessions'));
  for (const token of tokens.values()) assert.ok(!stored.includes(token));
  await TokenBlacklistService.add(tokens.get(one)!, 300);
  const remaining = (await action(hostId,'sync')).viewerCount;
  t.diagnostic('viewers after one token was revoked='+remaining);
  assert.equal(remaining,1);
  assert.ok(!present.has(one));
  present.add(one);
  assert.equal(await event(one),204);
  assert.ok(!present.has(one),'replayed provider admission after logout');
  await User.updateOne({_id:ids[3]},{$set:{'devices.0.isActivated':false}});
  assert.equal((await action(hostId,'sync')).viewerCount,0);
  assert.ok(!present.has(brief));
  await User.updateOne({_id:ids[3]},{$set:{'devices.0.isActivated':true}});
  await action(brief,'join');
  present.add(brief);
  await User.updateOne({_id:ids[0]},{$inc:{tokenVersion:1}});
  assert.equal((await action(brief,'sync')).status,'ended');
  assert.equal(present.size,0);
  assert.equal(live,false);
  assert.equal((await LiveStream.findById(revoked.streamId).select('+pilot.sessions'))?.pilot?.sessions,undefined);
  t.diagnostic(JSON.stringify({ confirmedViewers: 3, peakObserved: 2, finalPresent: 0, persistedComments: 2,
    finalRecords: records.length, hostAdmin: hostGrant.video.roomAdmin,
    viewerCanPublish: grants.video.canPublish, viewerCanSendData: grants.video.canPublishData, tokenTTL: grants.exp! - grants.iat! }));
});


test('delivery budget requires actual viewer time and all three cost components', () => {
  const sample = {
    currency: 'USD', mediaAndEgressMicros: 600, infrastructureMicros: 100, moderationMicros: 300,
    reconciledViewerSeconds: 120, ceilingPerViewerMinuteMicros: 500,
  };
  assert.equal(pilotCost({}).outcome, 'insufficient-evidence');
  assert.equal(pilotCost({ ...sample, moderationMicros: undefined }).outcome, 'insufficient-evidence');
  assert.equal(pilotCost({ ...sample, reconciledViewerSeconds: 0 }).outcome, 'insufficient-evidence');
  assert.equal(pilotCost({ ...sample, infrastructureMicros: -1 }).outcome, 'insufficient-evidence');
  assert.equal(pilotCost(sample).outcome, 'within-budget');
  const over = pilotCost({ ...sample, infrastructureMicros: 101 });
  assert.equal(over.outcome, 'over-budget');
  assert.equal(over.microsPerViewerMinute, '501');
});
