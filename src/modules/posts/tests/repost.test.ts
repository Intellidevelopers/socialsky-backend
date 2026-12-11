import test from 'node:test';
import assert from 'node:assert/strict';
import { Types } from 'mongoose';
import Post from '../posts.schema';
import { User } from '../../auth/auth.schema';
import { postService } from '../posts.service';
import { cacheService } from '../../../shared/services/cache.service';
import { candidateService } from '../../ranking/candidate.service';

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
  try {
    (Post as any).findOne = () => ({ select: () => ({ lean: async () => ({ user: postAuthor, visibility, mediaType: 'image', mediaProcessingStatus: 'ready', reposts }) }) });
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
