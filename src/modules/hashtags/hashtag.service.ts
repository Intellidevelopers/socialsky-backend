import { Types } from 'mongoose';
import Post from '../posts/posts.schema';
import { Story } from '../story/story.schema';
import { cacheService } from '../../shared/services/cache.service';
import { extractHashtags, toSlug } from '../../shared/utils/social-text.util';
import { Hashtag, HashtagFollow } from './hashtag.schema';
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
  postCount: hashtag.postsCount || 0,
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
    if (unique.length) {
      await Promise.all([
        cacheService.delPattern('hashtags:*'),
        cacheService.delPattern('search:*'),
      ]);
    }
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
    await cacheService.setJson(cacheKey, normalized, 120);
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
    await cacheService.setJson(cacheKey, normalized, 300);
    return normalized;
  }

  async getFeed(tagOrSlug: string, cursor?: string, limit = 20) {
    const tag = tagOrSlug.replace(/^#/, '').trim().toLowerCase();
    const pageSize = Math.min(limit, 50);
    const cacheKey = `hashtags:feed:${tag}:${cursor || 'start'}:${pageSize}`;
    const cached = await cacheService.getJson(cacheKey);
    if (cached) return cached;

    const filter: any = {
      isDeleted: false,
      visibility: 'public',
      hashtags: tag,
    };
    if (cursor) filter._id = { $lt: new Types.ObjectId(cursor) };

    const [hashtag, posts] = await Promise.all([
      Hashtag.findOne({ $or: [{ tag }, { slug: tag }] }).lean(),
      Post.find(filter)
      .populate('user', '_id username fullName profilePhoto')
      .sort({ _id: -1 })
      .limit(pageSize + 1)
        .lean(),
    ]);

    const hasNextPage = posts.length > pageSize;
    const items = hasNextPage ? posts.slice(0, -1) : posts;
    const result = {
      tag,
      hashtag: hashtag ? withCountAliases(hashtag) : null,
      posts: items,
      nextCursor: hasNextPage ? String(items[items.length - 1]._id) : null,
      hasMore: hasNextPage,
      hasNextPage,
    };
    await cacheService.setJson(cacheKey, result, 120);
    return result;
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

  async recomputeTrending() {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const hashtagStats = await Post.aggregate([
      { $match: { isDeleted: false, visibility: 'public', createdAt: { $gte: since }, hashtags: { $exists: true, $ne: [] } } },
      { $unwind: '$hashtags' },
      {
        $group: {
          _id: '$hashtags',
          views: { $sum: '$views' },
          likes: { $sum: { $size: { $ifNull: ['$likes', []] } } },
          comments: { $sum: { $size: { $ifNull: ['$comments', []] } } },
          reels: { $sum: { $cond: ['$isReel', 1, 0] } },
        },
      },
    ]);

    await Hashtag.updateMany({}, { $set: { isTrending: false } });
    for (const stat of hashtagStats) {
      const score = stat.views + stat.likes * 4 + stat.comments * 6 + stat.reels * 2;
      await Hashtag.updateOne({ tag: stat._id }, { $set: { engagementScore: score, isTrending: score >= 10 } });
    }

    const storyStats = await Story.aggregate([
      { $match: { createdAt: { $gte: since }, isDeleted: false, hashtags: { $exists: true, $ne: [] } } },
      { $unwind: '$hashtags' },
      { $group: { _id: '$hashtags', views: { $sum: { $size: { $ifNull: ['$seenBy', []] } } } } },
    ]);
    for (const stat of storyStats) {
      await Hashtag.updateOne({ tag: stat._id }, { $inc: { engagementScore: stat.views * 2 }, $set: { isTrending: true } });
    }

    await cacheService.delPattern('hashtags:*');
  }
}

export const hashtagService = new HashtagService();
