import { Chat, Message } from '../modules/chat/chat.schema';
import { SocketService } from '../shared/services/socket.service';
import { eraseAccount, ErasureReceipt } from '../modules/auth/account-erasure';
import { JobModel } from '../jobs/models/job.model';
import Post from '../modules/posts/posts.schema';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import mongoose, { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import routes from '../routes';
import { errorHandler } from '../shared/middleware/error.middleware';
import { initSocket } from '../config/socket';
import { EmailService } from '../shared/services/email.service';
import { OTPService } from '../shared/services/otp.service';
import { TokenBlacklistService } from '../shared/services/token-blacklist.service';
import { User } from '../modules/auth/auth.schema';
import { AdvertiserPayment, AdvertiserWalletTransaction, AdvertiserWallet } from '../modules/ads/wallet/wallet.schema';
import { Follow } from '../modules/follow/follow.schema';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
const integration = uri ? test : test.skip;
const app = express();
app.use(express.json());
app.use(routes);
app.use(errorHandler);
const server = http.createServer(app);
let origin: string;
let io: Awaited<ReturnType<typeof initSocket>>;
const codes = new Map<string, string>();
const save = async (email: string, code: string) => { codes.set(email, code); };

before(async () => {
  if (!uri) return;
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/\?replicaSet=rs0$/);
  assert.equal(process.env.NODE_ENV, 'test');
  EmailService.sendOTPEmail = save;
  EmailService.sendTwoFactorEmailCode = save;
  EmailService.sendPasswordResetOTPEmail = save;
  EmailService.sendLoginAlertEmail = async () => {};
  EmailService.sendWelcomeEmail = async () => {};
  await mongoose.connect(uri, { dbName: 'identity_' + randomUUID().replace(/-/g, '') });
  await Promise.all([User.init(), mongoose.model('Otp').init()]);
  io = await initSocket(server);
  server.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  origin = 'http://127.0.0.1:' + address.port;
});

after(async () => {
  if (!uri) return;
  if (io) await io.close();
  if (mongoose.connection.db) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

async function request(method: string, url: string, token?: string, body?: unknown, expected = 200) {
  const response = await fetch(origin + url, {
    method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(6_000),
  });
  const result = response.headers.get('content-type')?.includes('json') ? await response.json() as any : {};
  assert.equal(response.status, expected, method + ' ' + url + ': ' + response.status + ' ' + result.message);
  return result.data;
}

const password = 'example-password-12345';
async function register(name: string) {
  const email = name + '@example.test';
  const device = { deviceId: name + '-phone' };
  await request('POST', '/auth/register', undefined, {
    email, password, username: name, isEmailVerified: true, staffCapabilities: ['ads:moderate'], tokenVersion: 7,
  }, 201);
  const stored = await User.findOne({ email }).select('+staffCapabilities');
  assert.equal(stored?.isEmailVerified, false);
  assert.deepEqual(stored?.staffCapabilities, []);
  assert.equal(stored?.tokenVersion, 1);
  const verified = await request('POST', '/auth/verify-otp', undefined, { email, otp: codes.get(email), device });
  assert.ok(verified.device.id);
  return { ...verified, id: verified.user.id as string, email };
}

async function connectSocket(token: string, accepted: boolean) {
  // Exercise an actual Socket.IO connection over its HTTP polling transport.
  const path = origin + '/socket.io/?EIO=4&transport=polling';
  const handshake = await (await fetch(path, { signal: AbortSignal.timeout(5000) })).text();
  const poll = path + '&sid=' + JSON.parse(handshake.slice(1)).sid;
  await fetch(poll, { method: 'POST', body: '40' + JSON.stringify({ token }), signal: AbortSignal.timeout(5000) });
  const reply = await (await fetch(poll, { signal: AbortSignal.timeout(5000) })).text();
  assert.equal(reply.slice(0, 2), accepted ? '40' : '44');
  if (!accepted) {
    await fetch(poll, { method: 'POST', body: '1', signal: AbortSignal.timeout(5000) });
    return;
  }
  return io.sockets.sockets.get(JSON.parse(reply.split('\x1e')[0].slice(2)).sid);
}

integration('P0.2 excludes LIVE, seeding and spending, and gates all ten staff routes', async () => {
  const { token, id, email } = await register('containment');
  for (const [method, path] of [
    ['POST','/ads/demo/seed-demo'], ['POST','/ads/wallet/fund/initiate'], ['GET','/ads/wallet/fund/verify/x'],
    ['POST','/ads/analytics/events'], ['GET','/ads/delivery/feed'], ['GET','/ads/delivery/reel'],
    ['POST','/live/start'], ['POST','/live/' + id + '/gifts'], ['GET','/wallet'], ['GET','/gifts'],
  ]) await request(method, path, token, undefined, 404);
  const socket = await connectSocket(token, true);
  assert.ok(socket);
  assert.deepEqual(socket.eventNames().filter(event => String(event).startsWith('live:')), []);
  socket.disconnect(true);
  const advertiser = await request('POST', '/ads/advertisers', token, { businessName: 'Shop', businessEmail: email }, 201);
  assert.equal(advertiser.verificationStatus, 'pending');
  await request('PATCH', '/ads/advertisers/me', token, { verificationStatus: 'approved' }, 400);
  const submitted = await request('POST', '/ads/advertisers/me/submit-verification', token);
  assert.equal(submitted.verificationStatus, 'pending');
  const admin = '/ads/admin/moderation/';
  for (const category of ['advertisers', 'campaigns', 'creatives']) {
    await request('GET', admin + category + '/pending', token, undefined, 403);
    for (const action of ['approve', 'reject']) {
      await request('POST', admin + category + '/' + advertiser._id + '/' + action, token, {}, 403);
    }
  }
  await request('POST', admin + 'creatives/' + advertiser._id + '/request-changes', token, {}, 403);
  await User.updateOne({ _id: id }, { staffCapabilities: ['reports:moderate'] });
  await request('GET', admin + 'advertisers/pending', token, undefined, 403);
  await User.updateOne({ _id: id }, { staffCapabilities: ['ads:moderate'] });
  await request('GET', admin + 'advertisers/pending', token);
  assert.equal(await AdvertiserPayment.countDocuments(), 0);
  assert.equal(await AdvertiserWalletTransaction.countDocuments(), 0);
  assert.equal((await AdvertiserWallet.findOne({ advertiserId: advertiser._id }))?.balance, 0);
});

integration('OTP consumption is atomic and purpose-bound with rate and attempt bounds', async () => {
  const email = 'otp@example.test';
  const code = OTPService.generateOTP();
  await OTPService.storeOTP(email, code);
  await assert.rejects(OTPService.storeOTP(email, code), { statusCode: 429 });
  const stored = await mongoose.connection.collection('otps').findOne({ email });
  assert.ok(stored?.digest && !stored.otp && stored.digest !== code);
  assert.equal(await OTPService.verifyOTP(email, code, 'password'), false);
  const uses = await Promise.all(Array.from({ length: 20 }, () => OTPService.verifyOTP(email, code)));
  assert.equal(uses.filter(Boolean).length, 1);
  await OTPService.storeOTP(email, code);
  for (let i = 0; i < 5; i++) assert.equal(await OTPService.verifyOTP(email, '000000'), false);
  assert.equal(await OTPService.verifyOTP(email, code), false);
});

integration('profiles exclude security data and history and reject privileged changes on both aliases', async t => {
  const { id, token } = await register('profile');
  const snapshot = await request('GET', '/auth/me', token);
  await request('PATCH', '/users/profile', token, { tokenVersion: 900, staffCapabilities: ['reports:moderate'],
    password: 'do-not-store', 'passwordSecurity.twoFactorEnabled': true, bio: 'My profile' });
  await User.updateOne({ _id: id }, { 'passwordSecurity.twoFactorSecret': 'private', pushToken: 'private',
    watchHistory: Array.from({ length: 1000 }, () => ({ postId: new Types.ObjectId() })) });
  const current = await User.findById(id).select('+staffCapabilities +watchHistory');
  assert.ok(current);
  assert.equal(current.tokenVersion, 1);
  assert.equal(current.passwordSecurity.twoFactorEnabled, false);
  assert.deepEqual(current.staffCapabilities, []);
  const data = await request('GET', '/users/me', token);
  assert.deepEqual(Object.keys(data.user), Object.keys(snapshot.user));
  assert.equal(data.user.bio, 'My profile');
  for (const key of ['password','tokenVersion','passwordSecurity','watchHistory','devices','staffCapabilities','pushToken']) {
    assert.ok(!(key in data.user));
  }
  const security = await request('GET', '/security/settings', token);
  assert.ok(!('twoFactorSecret' in security.settings));
  const bytes = (value: any) => Buffer.byteLength(JSON.stringify(value));
  t.diagnostic('profile bytes legacy spread=' + bytes(current.toObject()) + ', safe (zero rows)=' + bytes(snapshot.user) + ', safe (1,000 history rows)=' + bytes(data.user));
  assert.ok(bytes(data.user) <= 5000);
});

integration('verified password login registers the device immediately, rotation and revocation still invalidate sessions', async () => {
  const first = await register('activation');
  const signIn = () => request('POST', '/auth/login', undefined, { email: first.email, password, device: { deviceId: 'second' } });
  const initial = await signIn();
  assert.ok(initial.device.id);
  assert.equal('isActivated' in initial.device, false);
  assert.equal(initial.user.username, 'activation');
  await request('GET', '/auth/me', initial.token);
  const login = await signIn();
  assert.notEqual(initial.device.id, login.device.id);
  await request('GET', '/auth/me', initial.token, undefined, 401);
  await request('GET', '/auth/me', login.token);
  const saved = await User.findById(first.id).lean();
  assert.equal(saved?.devices.filter(d => d.deviceId === 'second').length, 1);
  await request('POST', '/auth/push-token', first.token, {pushToken:'fixture-push-one'});
  assert.equal(String((await User.findById(first.id).select('+pushSessionId'))?.pushSessionId), first.device.id);
  const socket = await connectSocket(login.token, true);
  assert.ok(socket?.connected);
  await request('DELETE', '/settings/devices/' + login.device.id, first.token);
  assert.equal(socket.connected, false);
  assert.equal((await User.findById(first.id))?.pushToken,'fixture-push-one');
  await request('POST', '/auth/push-token', login.token, {pushToken:'revoked'}, 401);
  await request('GET', '/auth/me', login.token, undefined, 401);
  await connectSocket(login.token, false);
  await request('GET', '/auth/me', first.token);
  const has = TokenBlacklistService.has;
  try {
    TokenBlacklistService.has = async () => { throw new Error('database offline'); };
    await request('GET', '/auth/me', first.token, undefined, 503);
  } finally { TokenBlacklistService.has = has; }
  await request('POST', '/auth/logout', first.token);
  assert.ok(!(await User.findById(first.id))?.pushToken);
  await request('GET', '/auth/me', first.token, undefined, 401);
});

integration('reset verification consumes the code and a version-bound reset invalidates existing sessions', async () => {
  const { token, email } = await register('reset');
  await request('POST', '/auth/forgot-password', undefined, { email });
  const code = { email, otp: codes.get(email) };
  const grant = await request('POST', '/auth/verify-password-otp', undefined, code);
  await request('POST', '/auth/verify-password-otp', undefined, code, 400);
  const reset = { email, resetToken: grant.resetToken, password: 'different-123456' };
  await request('POST', '/auth/reset-password', undefined, reset);
  await request('POST', '/auth/reset-password', undefined, reset, 400);
  await request('GET', '/auth/me', token, undefined, 401);
  await connectSocket(token, false);
});

integration('two-factor challenge is bound to the selected method and account, then consumed once', async () => {
  const first = await register('twofactor');
  await User.updateOne({ _id: first.id }, { 'passwordSecurity.twoFactorEnabled': true, 'passwordSecurity.twoFactorMethod': 'email' });
  const login = await request('POST', '/auth/login', undefined, { email: first.email, password, device: { deviceId: 'twofactor-phone' } });
  assert.ok(login.requiresTwoFactor && !login.token);
  const challenge = { tempToken: login.tempToken, code: codes.get(first.email) };
  await request('POST', '/security/2fa/app/verify', undefined, challenge, 400);
  const device = await request('POST', '/security/2fa/email/verify', undefined, challenge);
  assert.ok(device.device.id);
  await request('POST', '/security/2fa/email/verify', undefined, challenge, 400);
  await request('POST', '/security/change-password', device.token, { currentPassword: password, newPassword: 'a-new-fixture-password' });
  await request('GET', '/auth/me', first.token, undefined, 401);
  await request('GET', '/auth/me', device.token, undefined, 401);
});

integration('block removes both follow edges and covers both public profile routes, including private accounts', async () => {
  const a = await register('alice');
  const b = await register('bob');
  await request('PATCH', '/settings/privacy', b.token, { privateAccount: true });
  await request('GET', '/users/public-profile/' + b.id, a.token, undefined, 404);
  await Follow.create([{ follower: a.id, following: b.id }, { follower: b.id, following: a.id }]);
  await request('GET', '/users/public-profile/' + b.id + '?anonymous=true', a.token);
  await request('POST', '/settings/block-user', a.token, { targetUserId: a.id }, 400);
  await request('POST', '/settings/block-user', a.token, { targetUserId: b.id });
  assert.equal(await Follow.countDocuments({ $or: [{ follower: a.id }, { following: a.id }] }), 0);
  await request('GET', '/auth/public-profile/username/alice', b.token, undefined, 404);
  await request('GET', '/users/public-profile/' + b.id, a.token, undefined, 404);
  await request('POST', '/settings/unblock-user', a.token, { targetUserId: b.id });
  await request('GET', '/users/public-profile/' + b.id, a.token, undefined, 404);
});

integration('staff review, appeal and enforcement use the reported account and preserve the first decision', async () => {
  const reporter = await register('reporter');
  const target = await register('target');
  const staff = await register('moderator');
  const second = await register('reviewer');
  for (const reviewer of [staff, second]) {
    await User.updateOne({ _id: reviewer.id }, { staffCapabilities: ['reports:moderate'] });
  }
  const data = { targetType: 'user', targetId: target.id, reason: 'Harassment' };
  const report = await request('POST', '/reports', reporter.token, data, 201);
  assert.equal(report.targetId, target.id);
  const route = '/reports/admin/' + report._id + '/decision';
  const decision = { decision: 'Evidence needed', status: 'dismissed' };
  await request('POST', route, reporter.token, decision, 403);
  await request('POST', route, staff.token, decision);
  const appeal = '/reports/' + report._id + '/appeal';
  await request('POST', appeal, target.token, { reason: 'additional context' }, 404);
  await request('POST', appeal, reporter.token, { reason: 'additional context' });
  await request('POST', appeal, reporter.token, { reason: 'duplicate appeal' }, 404);
  await request('POST', route, staff.token, decision, 404);
  await request('POST', route, second.token, { decision: 'Account suspended', status: 'resolved' });
  await request('GET', '/auth/me', target.token, undefined, 401);
  const [resolved] = await request('GET', '/reports/me', reporter.token);
  assert.equal(resolved.status, 'dismissed');
  assert.equal(resolved.appeal.status, 'resolved');
  assert.ok(!resolved.reviewer && !resolved.appeal.reviewer);
});

integration('erasure commits revocation and job together, cleans local account data, keeps provider exceptions open', async () => {
  const account = await register('erasure');
  const peer = await register('survivor');
  const uploads = mongoose.model('UploadSession');
  await uploads.create([account, peer].map(owner => ({
    _id: owner.id + '/draft', object: 'incoming/' + owner.id + '/source', fileName: 'private.mp4',
    state: 'open', expiresAt: new Date(Date.now() + 3600000),
  })));
  await Follow.create({ follower: account.id, following: peer.id });
  await Post.create({ user: account.id, mediaType: 'image', mediaUrl: 'https://example.test/avatar.jpg', text: 'removed' });
  const shared = await Post.create({ user: peer.id, mediaType: 'text', text: 'kept', likes: [account.id],
    comments: [{ text: 'removed', user: account.id }, { text: 'kept', user: peer.id, replies: [{ user: account.id, text: 'removed' }] }] });
  await request('POST', '/auth/delete-account', account.token, { password: 'wrong' }, 400);
  const receipt = await request('POST', '/auth/delete-account', account.token, { password }, 202);
  await request('GET', '/auth/me', account.token, undefined, 401);
  assert.equal(receipt.status, 'pending');
  assert.ok(await JobModel.exists({ type: 'erase-account', 'payload.receiptId': receipt.receiptId }));
  await eraseAccount(receipt.receiptId);
  await eraseAccount(receipt.receiptId);
  assert.equal(await User.exists({ _id: account.id }), null);
  assert.equal(await Follow.exists({ follower: account.id }), null);
  assert.equal(await Post.exists({ user: account.id }), null);
  assert.equal(await uploads.exists({ _id: account.id + '/draft' }), null);
  assert.ok(await uploads.exists({ _id: peer.id + '/draft' }));
  const retained = await Post.findById(shared._id).orFail();
  assert.equal(retained.likes.length, 0);
  assert.equal(retained.comments.length, 1);
  assert.equal(retained.comments[0].replies.length, 0);
  const status = await ErasureReceipt.findOne({ receiptId: receipt.receiptId }).orFail();
  assert.equal(status.status, 'review_required');
  assert.ok(status.outstanding.includes('storage-and-cdn'));
  assert.ok(await mongoose.model('ErasureAsset').exists({ receiptId: receipt.receiptId }));
  await request('GET', '/auth/me', peer.token);
});

integration('ranked, hashtag, search, recommendation and history views never serialize originals or private activity', async t => {
  const author = await register('author');
  const viewer = await register('audience');
  const reference = await Post.create({ user: viewer.id, text: 'related', mediaType: 'text', hashtags: ['forest'] });
  const values = {
    user: author.id, mediaType: 'video', isReel: true, text: 'forest', hashtags: ['forest'],
    mediaProcessingStatus: 'ready', visibility: 'public',
    storageKey: 'internal-fixture', playbackKey: 'internal-fixture',
    mediaUrl: 'https://example.test/internal-fixture.mp4',
    originalMediaUrl: 'https://example.test/internal-fixture.mp4', playbackUrl: 'https://example.test/public.m3u8',
    media: [{ storageKey: 'internal-fixture', originalUrl: 'internal-fixture', url: 'https://example.test/internal-fixture.mp4',
      playbackUrl: 'https://example.test/public.m3u8', processingStatus: 'ready' }],
    likes: [viewer.id], bookmarks: [viewer.id], comments: [{ text: 'internal-fixture', user: viewer.id }],
  };
  const post = await new Post(values).save();
  await User.updateOne({ _id: viewer.id }, { $push: { watchHistory: { postId: post._id } } });
  const paths: [string, (payload: any) => any[]][] = [
    ['/ranking/for-you?seed=7&postId=' + post._id, data => data.items],
    ['/hashtags/forest/feed', data => data.items],
    ['/search?q=%23forest&record=false', data => data.posts],
    ['/search/trending', data => data.reels],
    ['/ranking/recommendations/content/' + reference._id, data => data],
    ['/settings/watch-history', data => data.history.map((item: any) => item.post)],
  ];
  for (const [path, select] of paths) {
    const payload = await request('GET', path, viewer.token);
    const row = select(payload).find(item => item._id === String(post._id));
    assert.ok(row, path);
    assert.equal(row.media[0].url, values.playbackUrl);
    for (const key of ['likes', 'comments', 'bookmarks', 'reposts', 'notInterestedBy', 'viewedBy', 'submissionKey']) {
      assert.ok(!(key in row), path + ' exposes ' + key);
    }
    assert.ok(!JSON.stringify(row).includes('internal-fixture'), path);
  }
  await User.updateOne({ _id: author.id }, { suspendedAt: new Date() });
  for (const [path, select] of paths) {
    const payload = await request('GET', path, viewer.token);
    assert.ok(!select(payload).some(item => item._id === String(post._id)), path);
  }
  t.diagnostic('safe surfaces=' + paths.length + ', restricted after cached read=' + paths.length);
});

integration('inbox, quotes and receipts conceal a restricted historical share from both chat lookups', async () => {
  const reader = await register('reader');
  const writer = await register('writer');
  const originator = await register('creator');
  const post = await Post.create({ user: originator.id, text: 'share preview', mediaType: 'text', visibility: 'public' });
  const chat = await Chat.create({ participants: [reader.id, writer.id] });
  const shared = await Message.create({
    sender: writer.id, chat: chat._id, text: 'private-preview',
    media: [{ url: 'https://example.test/private-preview.jpg', mediaType: 'image' }],
    metadata: { shareType: 'post', shareTargetId: String(post._id) },
  });
  await Chat.updateOne({ _id: chat._id }, { lastMessage: shared._id });
  const recipientView = '/chat/recipient/' + writer.id;
  const allowed = await request('GET', recipientView, reader.token);
  assert.equal(allowed.lastMessage.text, 'private-preview');
  await User.updateOne({ _id: originator.id }, { $addToSet: { blockedUsers: reader.id } });
  const hidden = await request('GET', recipientView, reader.token);
  assert.equal(hidden.lastMessage, null);
  assert.equal(hidden.unreadCount, 0);
  const inbox = await request('GET', '/chat', reader.token);
  assert.equal(inbox.data[0].lastMessage, null);
  assert.ok(!JSON.stringify(inbox).includes('private-preview'));
  await Message.create({ sender: writer.id, chat: chat._id, text: 'hello', replyTo: shared._id });
  const thread = await request('GET', '/chat/' + chat._id + '/messages', reader.token);
  assert.equal(thread.data.length, 1);
  assert.equal(thread.data[0].text, 'hello');
  assert.ok(!thread.data[0].replyTo);
  await request('POST', '/chat/messages/' + shared._id + '/seen', reader.token, {}, 404);
  const stored = await Message.findById(shared._id).lean().orFail();
  assert.equal(stored.seenAt, null);
  assert.equal(stored.readBy.length, 0);
});

integration('a chat link resolves only the eligible peer and never acknowledges, creates or reopens a thread', async () => {
  const reader = await register('linkreader');
  const peer = await register('linkpeer');
  const other = await register('linkother');
  const chat = await Chat.create({ participants: [reader.id, peer.id] });
  const message = await Message.create({ sender: peer.id, chat: chat._id, text: 'unread' });
  const path = '/chat/' + chat._id + '/peer';
  const person = await request('GET', path, reader.token);
  assert.equal(person._id, peer.id);
  assert.ok(Object.keys(person).every(k => ['_id', 'username', 'fullName', 'profilePhoto'].includes(k)));
  assert.equal((await Message.findById(message._id).lean().orFail()).readBy.length, 0);
  await request('GET', path, other.token, undefined, 404);
  await request('GET', '/chat/' + new Types.ObjectId() + '/peer', reader.token, undefined, 404);
  await Chat.updateOne({ _id: chat._id }, { $addToSet: { deletedFor: reader.id } });
  await request('GET', path, reader.token, undefined, 404);
  assert.equal((await request('GET', path, peer.token))._id, reader.id);
  await User.updateOne({ _id: reader.id }, { $addToSet: { blockedUsers: peer.id } });
  await request('GET', path, peer.token, undefined, 404);
  assert.equal(await Chat.countDocuments({ participants: reader.id }), 1);
});

integration('outbound notifications disconnect an idle socket after a separate database write', async () => {
  const account = await register('secondinstance');
  const socket = await connectSocket(account.token, true);
  assert.ok(socket?.connected);
  await User.updateOne({ _id: account.id }, { $inc: { tokenVersion: 1 } });
  await SocketService.emitToUser(account.id, 'notification', { text: 'new' });
  assert.ok(!socket.connected);
});
