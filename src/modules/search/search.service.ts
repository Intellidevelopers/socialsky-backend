import { Types } from 'mongoose';
import { User } from '../auth/auth.schema';
import Post from '../posts/posts.schema';
import { Story } from '../story/story.schema';
import { Hashtag, HashtagFollow } from '../hashtags/hashtag.schema';
import { cacheService, CACHE_TTL } from '../../shared/services/cache.service';
import { RecentSearch } from './search.schema';

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const withHashtagCountAliases = (hashtag: any) => ({
  ...hashtag,
  postCount: hashtag.postsCount || 0,
  totalPostsCount: (hashtag.postsCount || 0) + (hashtag.reelsCount || 0),
});

export class SearchService {
  async search(userId: Types.ObjectId, query: string, limit = 10, shouldRecord = true) {
    const q = query.trim();
    if (!q) return { users: [], posts: [], reels: [], stories: [], hashtags: [] };

    if (shouldRecord) {
      await this.record(userId, q);
    }
    const regex = new RegExp(escapeRegex(q), 'i');
    const pageSize = Math.min(limit, 25);

    const [user, interests] = await Promise.all([
      User.findById(userId).select('interests').lean(),
      this.getUserInterests(userId),
    ]);
    const personalizationTags = [...new Set([...(user?.interests || []), ...interests])].map((tag) => String(tag).toLowerCase());

    const [users, posts, reels, stories, hashtags] = await Promise.all([
      User.find({ $or: [{ username: regex }, { fullName: regex }] })
        .select('_id username fullName profilePhoto bio')
        .limit(pageSize)
        .lean(),
      Post.find({ isDeleted: false, visibility: 'public', $or: [{ text: regex }, { hashtags: q.toLowerCase().replace(/^#/, '') }] })
        .populate('user', '_id username fullName profilePhoto')
        .sort({ views: -1, _id: -1 })
        .limit(pageSize)
        .lean(),
      Post.find({ isDeleted: false, visibility: 'public', mediaType: 'video', $or: [{ text: regex }, { hashtags: q.toLowerCase().replace(/^#/, '') }] })
        .populate('user', '_id username fullName profilePhoto')
        .sort({ views: -1, _id: -1 })
        .limit(pageSize)
        .lean(),
      Story.find({ isDeleted: false, isArchived: false, expiresAt: { $gt: new Date() }, $or: [{ text: regex }, { hashtags: q.toLowerCase().replace(/^#/, '') }] })
        .populate('user', '_id username fullName profilePhoto')
        .sort({ _id: -1 })
        .limit(pageSize)
        .lean(),
      Hashtag.find({ $or: [{ tag: regex }, { slug: regex }] })
        .sort({ engagementScore: -1, followersCount: -1 })
        .limit(pageSize)
        .lean(),
    ]);

    const rankContent = (items: any[]) =>
      items
        .map((item) => ({
          ...item,
          searchScore:
            (item.views || 0) +
            ((item.likes || []).length || 0) * 4 +
            (Date.now() - new Date(item.createdAt).getTime() < 86400000 ? 20 : 0) +
            ((item.hashtags || []).some((tag: string) => personalizationTags.includes(tag)) ? 25 : 0),
        }))
        .sort((a, b) => b.searchScore - a.searchScore);

    return {
      users,
      posts: rankContent(posts),
      reels: rankContent(reels),
      stories,
      hashtags: hashtags.map(withHashtagCountAliases),
    };
  }

  async autocomplete(userId: Types.ObjectId, query: string, limit = 8) {
    const q = query.trim().toLowerCase();
    const cacheKey = `search:autocomplete:${userId}:${q}:${limit}`;
    const cached = await cacheService.getJson(cacheKey);
    if (cached) return cached;

    const regex = new RegExp(`^${escapeRegex(q)}`, 'i');
    const [users, hashtags, recent] = await Promise.all([
      User.find(q ? { username: regex } : {}).select('_id username fullName profilePhoto').limit(limit).lean(),
      Hashtag.find(q ? { tag: regex } : {}).sort({ engagementScore: -1 }).limit(limit).lean(),
      RecentSearch.find({ userId, ...(q ? { query: regex } : {}) }).sort({ updatedAt: -1 }).limit(limit).lean(),
    ]);

    const result = { users, hashtags: hashtags.map(withHashtagCountAliases), recent };
    await cacheService.setJson(cacheKey, result, CACHE_TTL.SEARCH_AUTOCOMPLETE);
    return result;
  }

  async trending(limit = 10) {
    const cacheKey = `search:trending:${limit}`;
    const cached = await cacheService.getJson(cacheKey);
    if (cached) return cached;

    const [hashtags, reels, posts, creators] = await Promise.all([
      Hashtag.find({ isTrending: true }).sort({ engagementScore: -1 }).limit(limit).lean(),
      Post.find({ isDeleted: false, visibility: 'public', isReel: true })
        .populate('user', '_id username fullName profilePhoto')
        .sort({ views: -1, _id: -1 })
        .limit(limit)
        .lean(),
      // Trending Posts: public content sorted by engagement
      Post.find({ isDeleted: false, visibility: 'public' })
        .populate('user', '_id username fullName profilePhoto')
        .sort({ views: -1, likes: -1, _id: -1 })
        .limit(limit)
        .lean(),
      // Trending Creators: verified or high followers sorted by follower count
      User.find({ isVerified: true })
        .select('_id username fullName profilePhoto followersCount')
        .sort({ followersCount: -1, _id: -1 })
        .limit(limit)
        .lean(),
    ]);
    const result = {
      hashtags: hashtags.map(withHashtagCountAliases),
      reels,
      posts,
      creators,
    };
    await cacheService.setJson(cacheKey, result, CACHE_TTL.SEARCH_TRENDING);
    return result;
  }

  async recent(userId: Types.ObjectId, limit = 20) {
    return RecentSearch.find({ userId }).sort({ updatedAt: -1 }).limit(Math.min(limit, 50)).lean();
  }

  async clearRecent(userId: Types.ObjectId) {
    await RecentSearch.deleteMany({ userId });
    await cacheService.delPattern(`search:autocomplete:${userId}:*`);
  }

  async record(userId: Types.ObjectId, query: string) {
    await RecentSearch.findOneAndUpdate(
      { userId, query: query.trim(), targetType: 'query', targetId: null },
      { $set: { query: query.trim(), targetType: 'query', targetId: null } },
      { upsert: true, returnDocument: 'after' }
    );
    // Note: autocomplete cache is not cleared on every query record.
    // The 60s TTL handles freshness naturally without flushing cache on every keystroke/search.
  }

  private async getUserInterests(userId: Types.ObjectId): Promise<string[]> {
    const followedTags = await HashtagFollow.find({ userId }).select('tag').limit(100).lean();
    return followedTags.map((item: any) => item.tag);
  }
}

export const searchService = new SearchService();
