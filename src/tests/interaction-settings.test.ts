import { TokenBlacklistService } from '../shared/services/token-blacklist.service';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { AddressInfo } from 'node:net';
import mongoose, { Types } from 'mongoose';
import jwt from 'jsonwebtoken';
import app from '../app';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';
import { Follow } from '../modules/follow/follow.schema';
import Post from '../modules/posts/posts.schema';
import { Chat } from '../modules/chat/chat.schema';
import { Mention } from '../modules/mentions/mention.schema';
import { ProfileView } from '../modules/profile-view/profile-view.schema';
import { profileViewService } from '../modules/profile-view/profile-view.service';
import { resolveMentionedUsers } from '../shared/utils/social-text.util';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('interaction controls are enforced against other accounts', {
  skip: !uri && !process.env.CI && 'Requires a disposable local replica',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/\?replicaSet=rs0$/.test(uri));
  const oid = () => new Types.ObjectId();
  const dbName = 'test_interactions_' + oid();
  await mongoose.connect(uri, { dbName });
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/v1';
  const [owner, follower, stranger, author] = Array.from({ length: 4 }, oid);
  await Promise.all([User.init(), Post.init(), Follow.init(), Chat.init()]);
  await User.collection.insertMany([owner, follower, stranger, author].map((_id, i) => ({
    _id, isEmailVerified: true, email: 'person' + i + '@example.test', username: 'person' + i,
    devices: [{ _id, isActivated: true }], tokenVersion: 1, blockedUsers: [],
  })));
  await Follow.collection.insertMany([{ follower, following: owner }, { follower: owner, following: author }]);
  const id = oid();
  const video = {
    user: owner, mediaType: 'video', isDeleted: false, visibility: 'public', allowComments: true,
    mediaProcessingStatus: 'ready', playbackUrl: 'https://example.test/master.m3u8',
    originalMediaUrl: 'https://example.test/do-not-share.mp4',
    mediaVariants: [{ url: 'https://example.test/high.m3u8', bandwidth: 1000 },
      { url: 'https://example.test/source.m3u8', bandwidth: 300 }],
  };
  await Post.collection.insertOne({ ...video, _id: id } as any);
  const base = '/posts/' + id;
  let count = 0;
  async function request(who: Types.ObjectId | null, path: string, method = 'GET', body?: unknown, expected = 200) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (who) headers.Authorization = 'Bearer ' + jwt.sign(
      { id: String(who), sid: String(who), tokenVersion: 1 }, env.JWT.SECRET, { expiresIn: '5m' });
    const response = await fetch(url + path, {
      headers, method, body: JSON.stringify(body), signal: AbortSignal.timeout(6000),
    });
    const payload = await response.json() as any;
    assert.equal(response.status, expected, method + ' ' + path + ' ' + JSON.stringify(payload.error));
    count++;
    if (expected === 403 && path.endsWith('/download')) {
      assert.equal(payload.error.code, who === follower ? 'DOWNLOAD_AUDIENCE' : 'DOWNLOAD_DISABLED');
    }
    return payload.data;
  }
  const update = async (patch: object) => (await request(owner, '/settings/privacy', 'PATCH', patch)).settings;

  await t.test('legacy defaults, partial writes, isolation, allowlist and booleans', async () => {
    await request(null, '/settings/privacy', 'GET', undefined, 401);
    const verify = t.mock.method(TokenBlacklistService, 'has');
    const { settings } = await request(owner, '/settings/privacy');
    assert.equal(verify.mock.callCount(), 1);
    verify.mock.restore();
    assert.deepEqual(settings, {
      privateAccount: false, readReceipts: true, profileDiscovery: true,
      downloads: true, profileViews: true, reuse: true, comments: 'everyone',
      messageRequests: 'everyone', mentions: 'everyone', followingList: 'everyone', likedVideos: 'nobody',
    });
    for (const invalid of [{ downloads: 'false' }, { reuse: 0 }, { likedVideos: true }, { followingList: 'friends' },
      { profileViews: false, tokenVersion: 2 }, { 'privacy.mentions': 'nobody' }, [], {}]) {
      await request(owner, '/settings/privacy', 'PATCH', invalid, 400);
    }
    await Promise.all([update({ comments: 'followers' }), update({ mentions: 'nobody' })]);
    const after = (await request(owner, '/settings/privacy')).settings;
    assert.deepEqual(after, { ...settings, comments: 'followers', mentions: 'nobody' });
    assert.deepEqual((await request(stranger, '/settings/privacy')).settings, settings);
  });

  await t.test('comments, replies and mentions honor each account and per-post choice', async () => {
    assert.equal((await request(stranger, base + '/comments/allowed')).isCommentAllowed, false);
    await request(stranger, base + '/comments', 'POST', { text: 'No' }, 403);
    const allowed = await request(follower, base + '/comments', 'POST', { text: 'Hi @person0' }, 201);
    const comment = base + '/comments/' + allowed.comment._id;
    await request(stranger, comment, 'POST', { text: 'No' }, 403);
    const reply = await request(follower, comment, 'POST', { text: 'Hi @person0', mentionedUserId: owner }, 201);
    assert.equal(reply.reply.mentionedUser, null);
    assert.equal(await Mention.countDocuments({ mentionedUserId: owner }), 0);
    assert.deepEqual((await request(follower, '/mentions/autocomplete?q=person0')).users, []);
    await update({ mentions: 'followers' });
    assert.equal((await resolveMentionedUsers('@person0', follower)).length, 1);
    assert.equal((await resolveMentionedUsers('@person0', stranger)).length, 0);
    const suggestions = (await request(follower, '/mentions/autocomplete?q=person0')).users;
    assert.equal(suggestions.length, 1);
    assert.ok(!('privacy' in suggestions[0]));
    await Post.updateOne({ _id: id }, { allowComments: false });
    await request(follower, base + '/comments', 'POST', { text: 'No' }, 403);
    await Post.updateOne({ _id: id }, { allowComments: true });
  });

  await t.test('requests require the selected relationship and accepted chats stay open', async () => {
    await update({ messageRequests: 'followers' });
    const note = { recipientId: owner, note: 'Hello' };
    await request(stranger, '/chat/requests', 'POST', note, 404);
    assert.equal((await request(stranger, '/chat/recipient/' + owner)).access, 'closed');
    await request(follower, '/chat/requests', 'POST', note);
    const incoming = (await request(owner, '/chat/requests')).requests;
    assert.equal(incoming.length, 1);
    await request(owner, '/chat/requests/' + incoming[0]._id, 'PATCH', { decision: 'accept' });
    await update({ messageRequests: 'nobody' });
    assert.ok((await request(follower, '/chat/recipient/' + owner))._id);
    await request(stranger, '/chat/requests', 'POST', note, 404);
  });

  await t.test('download grants and reposts recheck permission, undo and author access survive', async () => {
    await request(stranger, base + '/repost', 'POST');
    const grant = await request(stranger, base + '/download');
    assert.deepEqual(grant.files, [{ url: 'https://example.test/source.m3u8', type: 'video' }]);
    assert.ok(!JSON.stringify(grant).includes('do-not-share'));
    const source = { resolution: 'source', url: 'https://example.test/source.m3u8', bandwidth: 2660000 };
    const small = { resolution: '480p', url: 'https://example.test/480p.m3u8', bandwidth: 2660000 };
    const preferred = async (mediaVariants: typeof source[], expected: string) => {
      await Post.updateOne({ _id: id }, { mediaVariants });
      const file = (await request(stranger, base + '/download')).files[0];
      assert.equal(file.url, expected);
    };
    await preferred([], video.playbackUrl);
    await preferred([source, small], small.url);
    await preferred([small, source], small.url);
    await preferred([small, { ...source, bandwidth: 2000000 }], source.url);
    await update({ reuse: false, downloads: false });
    await request(stranger, base + '/download', 'GET', undefined, 403);
    await request(stranger, base + '/repost', 'POST', undefined, 403);
    assert.equal((await request(stranger, base + '/repost', 'DELETE')).isReposted, false);
    assert.equal((await request(owner, base + '/download')).postId, String(id));
    await update({ downloads: true, privateAccount: true });
    await request(stranger, base + '/download', 'GET', undefined, 404);
    await request(follower, base + '/download', 'GET', undefined, 403);
    await update({ privateAccount: false });
    assert.equal((await request(stranger, base + '/download')).files[0].url, source.url);
  });

  await t.test('following and liked videos have independent gates and filter unavailable rows', async () => {
    const liked = '/posts/liked/' + owner;
    await request(follower, liked, 'GET', undefined, 404);
    const good = oid();
    await Post.collection.insertMany([
      { ...video, _id: good, user: author, likes: [owner] },
      { ...video, _id: oid(), user: author, visibility: 'private', likes: [owner] },
      { ...video, _id: oid(), user: author, isDeleted: true, likes: [owner] },
      { ...video, _id: oid(), user: author, mediaProcessingStatus: 'failed', likes: [owner] },
    ] as any);
    assert.ok((await Post.collection.indexes()).some(index => index.key.likes === 1 &&
      index.key.isDeleted === 1 && index.key._id === -1));
    await update({ followingList: 'nobody', likedVideos: 'followers' });
    assert.equal((await request(owner, '/follows/following/me')).data.length, 1);
    await request(follower, '/follows/' + owner + '/following', 'GET', undefined, 404);
    await request(stranger, liked, 'GET', undefined, 404);
    const list = await request(follower, liked);
    assert.deepEqual(list.posts.map((p: any) => p._id), [String(good)]);
    assert.equal(list.posts[0].isLiked, false);
    const profile = (await request(follower, '/auth/public-profile/' + owner + '?anonymous=true')).user;
    assert.equal(profile.canViewLikedVideos, true);
    assert.equal(profile.canViewFollowing, false);
    assert.ok(!('privacy' in profile));
    await User.updateOne({ _id: author }, { blockedUsers: [follower] });
    assert.deepEqual((await request(follower, liked)).posts, []);
    await update({ followingList: 'followers', likedVideos: 'nobody' });
    await request(follower, '/follows/' + owner + '/following');
    await request(follower, liked, 'GET', undefined, 404);
  });

  await t.test('profile visits require reciprocal participation, including existing history', async () => {
    await profileViewService.logView(follower, owner);
    assert.equal((await request(owner, '/auth/viewers')).length, 1);
    await request(follower, '/settings/privacy', 'PATCH', { profileViews: false });
    await profileViewService.logView(follower, owner);
    assert.deepEqual(await request(owner, '/auth/viewers'), []);
    await update({ profileViews: false });
    await profileViewService.logView(stranger, owner);
    assert.equal(await ProfileView.countDocuments({ profileOwner: owner }), 1);
    assert.deepEqual(await request(owner, '/auth/viewers'), []);
  });
  t.diagnostic('Verified HTTP responses ' + count);
});
