import test from 'node:test';
import assert from 'node:assert/strict';
import { Types } from 'mongoose';
import express from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../../../config/env';
import { TokenBlacklistService } from '../../../shared/services/token-blacklist.service';
import { errorHandler } from '../../../shared/middleware/error.middleware';
import postRoutes from '../posts.routes';
import Post from '../posts.schema';
import { User } from '../../auth/auth.schema';
import { postService } from '../posts.service';
import { cacheService } from '../../../shared/services/cache.service';
import { candidateService } from '../../ranking/candidate.service';
import { eligibilityService } from '../../ranking/eligibility.service';
import { buildMediaContract } from '../media-contract';

const actor = new Types.ObjectId();
const author = new Types.ObjectId();
const id = new Types.ObjectId();

test('reposting and undo are idempotent and preserve the original post', async () => {
  const originalFind = Post.findOne;
  const originalUpdate = Post.findOneAndUpdate;
  const originalExists = User.exists;
  const originalBump = cacheService.bumpNamespaceVersion;
  let reposts: Types.ObjectId[] = [];
  let visibility = 'public';
  let postAuthor = author;
  let blocked = false;
  let mediaType = 'image';
  let mediaProcessingStatus: string | null = 'ready';
  let mediaUrl: string | null = null;
  try {
    (Post as any).findOne = () => ({ select: () => ({ lean: async () => ({ user: postAuthor, visibility, mediaType, mediaProcessingStatus, mediaUrl, reposts }) }) });
    (User as any).exists = async () => blocked ? { _id: actor } : null;
    (cacheService as any).bumpNamespaceVersion = async () => '1';
    (Post as any).findOneAndUpdate = (filter: any, update: any) => ({ select: async () => {
      assert.equal(String(filter._id), String(id));
      if (update.$addToSet && !reposts.some(v => String(v) === String(actor))) reposts.push(update.$addToSet.reposts);
      if (update.$pull) reposts = reposts.filter(v => String(v) !== String(actor));
      return { reposts };
    } });
    blocked = true;
    await assert.rejects(() => postService.setRepost(String(id), actor, true), /unavailable/);
    blocked = false;
    postAuthor = actor;
    await assert.rejects(() => postService.setRepost(String(id), actor, true), /own post/);
    postAuthor = author;
    assert.deepEqual(await postService.setRepost(String(id), actor, true), { isReposted: true, repostsCount: 1 });
    assert.deepEqual(await postService.setRepost(String(id), actor, true), { isReposted: true, repostsCount: 1 });
    mediaType = 'video';
    mediaProcessingStatus = 'none';
    mediaUrl = 'https://example.com/legacy.mp4';
    assert.deepEqual(await postService.setRepost(String(id), actor, true), { isReposted: true, repostsCount: 1 });
    mediaProcessingStatus = null;
    assert.deepEqual(await postService.setRepost(String(id), actor, true), { isReposted: true, repostsCount: 1 });
    mediaProcessingStatus = 'processing';
    await assert.rejects(() => postService.setRepost(String(id), actor, true), /Only public/);
    mediaProcessingStatus = 'none';
    mediaUrl = null;
    await assert.rejects(() => postService.setRepost(String(id), actor, true), /Only public/);
    visibility = 'private';
    await assert.rejects(() => postService.setRepost(String(id), actor, true), /Only public/);
    assert.deepEqual(await postService.setRepost(String(id), actor, false), { isReposted: false, repostsCount: 0 });
    assert.deepEqual(await postService.setRepost(String(id), actor, false), { isReposted: false, repostsCount: 0 });
  } finally { (Post as any).findOne = originalFind; (Post as any).findOneAndUpdate = originalUpdate; (User as any).exists = originalExists; (cacheService as any).bumpNamespaceVersion = originalBump; }
});

test('following candidates include public reposts by followed users and retain attribution', async () => {
  const originalFind = Post.find;
  let filter: any;
  const original = { _id: id, user: author, reposts: [actor], visibility: 'public', mediaType: 'image', mediaProcessingStatus: 'ready', isDeleted: false };
  try {
    (Post as any).find = (query: any) => { filter = query; const chain: any = { populate: () => chain, sort: () => chain, limit: () => chain, lean: async () => [original] }; return chain; };
    const result = await candidateService.getFollowingCandidates(new Types.ObjectId(), [actor], [], [], 10);
    assert.equal(result.length, 1);
    assert.equal(result[0].repostedByFollowed, true);
    assert.equal(filter.$or[1].visibility, 'public');
    assert.deepEqual(filter.$or[1].reposts.$in, [actor]);
  } finally { (Post as any).find = originalFind; }
});


test('legacy videos with a playable URL are eligible and marked playable', () => {
  const post = { user: author, mediaType: 'video', visibility: 'public', isDeleted: false, mediaProcessingStatus: 'none', mediaUrl: 'https://example.com/video.mp4' };
  assert.equal(eligibilityService.isPostEligible(post, actor), true);
  assert.equal(buildMediaContract(post).isPlayable, true);
  assert.equal(eligibilityService.isPostEligible({ ...post, mediaProcessingStatus: 'processing' }, actor), false);
  assert.equal(eligibilityService.isPostEligible({ ...post, mediaUrl: null }, actor), false);
  assert.equal(eligibilityService.isPostEligible({ ...post, mediaProcessingStatus: null, media: [{ url: post.mediaUrl, processingStatus: 'processing' }] }, actor), false);
});


test('authenticated repost and undo reach the real HTTP routes', async () => {
  const original = { has: TokenBlacklistService.has, findById: User.findById, setRepost: postService.setRepost };
  let active = false;
  const app = express();
  app.use(express.json());
  app.use('/api/v1/posts', postRoutes);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  try {
    (TokenBlacklistService as any).has = async () => false;
    (User as any).findById = async () => ({ tokenVersion: 1, isEmailVerified: true, devices: [{ _id: actor, isActivated: true }] });
    (postService as any).setRepost = async (postId: string, userId: Types.ObjectId, enabled: boolean) => {
      assert.equal(postId, String(id));
      assert.equal(String(userId), String(actor));
      active = enabled;
      return { isReposted: active, repostsCount: active ? 1 : 0 };
    };
    const token = jwt.sign({ id: String(actor), sid: String(actor), tokenVersion: 1 }, env.JWT.SECRET, { expiresIn: '1m' });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}/api/v1/posts/${id}/repost`;
    for (const [method, expected] of [['POST', true], ['DELETE', false]] as const) {
      const response = await fetch(url, { method, headers: { Authorization: `Bearer ${token}` } });
      assert.equal(response.status, 200);
      const body: any = await response.json();
      assert.equal(body.data.isReposted, expected);
    }
  } finally {
    (TokenBlacklistService as any).has = original.has;
    (User as any).findById = original.findById;
    (postService as any).setRepost = original.setRepost;
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
