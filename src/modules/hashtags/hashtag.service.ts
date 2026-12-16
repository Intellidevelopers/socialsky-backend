import { Types } from 'mongoose';
import Post from '../posts/posts.schema';
import { Story } from '../story/story.schema';
import { Follow } from '../follow/follow.schema';
import { User } from '../auth/auth.schema';
import { cacheService, CACHE_TTL } from '../../shared/services/cache.service';
import { extractHashtags, toSlug } from '../../shared/utils/social-text.util';
import { Hashtag, HashtagFollow } from './hashtag.schema';
import { hashtagRankingService } from '../ranking/hashtag-ranking.service';
import logger from '../../shared/logger';

type SourceType = 'post' | 'reel' | 'story' | 'comment';

const incField = (sourceType: SourceType) => {
  if (sourceType === 'reel') return 'reelsCount';
  if (sourceType === 'story') return 'storiesCount';
  if (sourceType === 'comment') return 'commentsCount';
  return 'postsCount';
};

const withCountAliases = (hashtag: any) => ({
  ...hashtag,
  // Consumers present this as the hashtag's usage count. Reels are posts too
  // from the user's point of view, so do not hide them behind a separate field.
  postsCount: (hashtag.postsCount || 0) + (hashtag.reelsCount || 0),
  postCount: (hashtag.postsCount || 0) + (hashtag.reelsCount || 0),
  totalPostsCount: (hashtag.postsCount || 0) + (hashtag.reelsCount || 0),
});

export class HashtagService {
  async syncText(text: string, sourceType: SourceType): Promise<string[]> {
    logger.info(`[HashtagService.syncText] Called with text: "${text}", sourceType: ${sourceType}`);
    const tags = extractHashtags(text);
    logger.info(`[HashtagService.syncText] Extracted tags:`, tags);
    await this.ensureTags(tags, sourceType);
    return tags;
  }

  async ensureTags(tags: string[], sourceType: SourceType): Promise<void> {
    logger.info(`[HashtagService.ensureTags] Called with tags:`, tags, `sourceType: ${sourceType}`);
    const unique = [...new Set(tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))];
    logger.info(`[HashtagService.ensureTags] Unique tags:`, unique);
    const field = incField(sourceType);
    logger.info(`[HashtagService.ensureTags] Incrementing field:`, field);
    for (const tag of unique) {
      logger.info(`[HashtagService.ensureTags] Processing tag:`, tag);
      const result = await Hashtag.findOneAndUpdate(
        { tag },
        {
          $setOnInsert: { tag, slug: toSlug(tag) || tag },
          $inc: { [field]: 1 },
        },
        { upsert: true, returnDocument: 'after' }
      );
      logger.info(`[HashtagService.ensureTags] Updated hashtag:`, result);
    }
    // Content creation must be visible immediately in hashtag details and counts.
    // This cache is process-local, so targeted invalidation is inexpensive.
    await Promise.all([
      cacheService.delPattern('hashtags:*', { reason: 'hashtag-content-created', maxKeys: 500 }),
      cacheService.delPattern('ranking:hashtag:*', { reason: 'hashtag-content-created', maxKeys: 500 }),
    ]);
  }

  async search(query: string, limit = 20) {
    const q = query.replace(/^#/, '').trim().toLowerCase();
    const cacheKey = `hashtags:search:${q}:${limit}`;
    const cached = await cacheService.getJson(cacheKey);
    if (cached) return cached;

    const result = await Hashtag.find(q ? { tag: { $regex: `^${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, $options: 'i' } } : {})
      .sort({ engagementScore: -1, followersCount: -1 })
      .limit(Math.min(limit, 50))
      .lean();

    const normalized = result.map(withCountAliases);
    await cacheService.setJson(cacheKey, normalized, CACHE_TTL.HASHTAG_SEARCH);
    return normalized;
  }

  async trending(limit = 20) {
    const cacheKey = `hashtags:trending:${limit}`;
    const cached = await cacheService.getJson(cacheKey);
    if (cached) return cached;

    const result = await Hashtag.find({ isTrending: true })
      .sort({ engagementScore: -1 })
      .limit(Math.min(limit, 50))
      .lean();

    const normalized = result.map(withCountAliases);
    await cacheService.setJson(cacheKey, normalized, CACHE_TTL.HASHTAG_TRENDING);
    return normalized;
  }

  async getFeed(tagOrSlug: string, cursor?: string, limit = 20, viewerId?: Types.ObjectId) {
    const tag = tagOrSlug.replace(/^#/, '').trim().toLowerCase();
    const pageSize = Math.min(limit, 50);

    // Build viewer context for ranking
    let viewerContext: import('../ranking/ranking.interface').ViewerContext;
    if (viewerId) {
      const [followingDocs, viewerDoc] = await Promise.all([
        Follow.find({ follower: viewerId }).select('following').lean(),
        User.findById(viewerId).select('interests blockedUsers').lean(),
      ]);
      viewerContext = {
        userId: viewerId,
        interests: (viewerDoc as any)?.interests || [],
        followingIds: followingDocs.map((f: any) => f.following),
        blockedUserIds: (viewerDoc as any)?.blockedUsers || [],
      };
    } else {
      viewerContext = {
        userId: new Types.ObjectId(),
        interests: [],
        followingIds: [],
        blockedUserIds: [],
      };
    }

    // Delegate to ranked hashtag pipeline — no raw sort({ _id: -1 })
    return hashtagRankingService.getRankedHashtagFeed(
      tag,
      viewerContext,
      cursor,
      pageSize,
      false,
      viewerId
    );
  }

  async recomputeTrending() {
    // Delegate to velocity-based trend computation — no lifetime accumulation
    return hashtagRankingService.recomputeTrendVelocity();
  }

  async follow(userId: Types.ObjectId, tagOrSlug: string) {
    const tag = tagOrSlug.replace(/^#/, '').trim().toLowerCase();
    const hashtag = await Hashtag.findOneAndUpdate(
      { tag },
      { $setOnInsert: { tag, slug: toSlug(tag) || tag } },
      { upsert: true, returnDocument: 'after' }
    );

    const result = await HashtagFollow.updateOne(
      { userId, hashtagId: hashtag._id },
      { $setOnInsert: { userId, hashtagId: hashtag._id, tag } },
      { upsert: true }
    );
    if (result.upsertedCount > 0) {
      await Hashtag.updateOne({ _id: hashtag._id }, { $inc: { followersCount: 1 } });
    }
    return { isFollowing: true };
  }

  async unfollow(userId: Types.ObjectId, tagOrSlug: string) {
    const tag = tagOrSlug.replace(/^#/, '').trim().toLowerCase();
    const follow = await HashtagFollow.findOneAndDelete({ userId, tag });
    if (follow) {
      await Hashtag.updateOne({ _id: follow.hashtagId }, { $inc: { followersCount: -1 } });
    }
    return { isFollowing: false };
  }
}

export const hashtagService = new HashtagService();
