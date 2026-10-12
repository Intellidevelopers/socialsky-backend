import { Types } from 'mongoose';
import { User } from '../auth/auth.schema';
import Post from '../posts/posts.schema';
import { Story } from '../story/story.schema';
import { Hashtag, HashtagFollow } from '../hashtags/hashtag.schema';
import { cacheService, CACHE_TTL } from '../../shared/services/cache.service';
import { RecentSearch } from './search.schema';
import { featureService } from '../ranking/feature.service';
import { scoringService } from '../ranking/scoring.service';
import { diversityService } from '../ranking/diversity.service';
import { ViewerContext } from '../ranking/ranking.interface';
import { Follow } from '../follow/follow.schema';
import { buildPrefixRange, normalizeSearchText, normalizeSearchToken } from '../../shared/search/search-normalize';

const withHashtagCountAliases = (hashtag: any) => ({
  ...hashtag,
  postCount: hashtag.postsCount || 0,
  totalPostsCount: (hashtag.postsCount || 0) + (hashtag.reelsCount || 0),
});

export class SearchService {
  private async buildViewerContext(userId: Types.ObjectId): Promise<ViewerContext> {
    const [followingDocs, viewerDoc] = await Promise.all([
      Follow.find({ follower: userId }).select('following').lean(),
      User.findById(userId).select('interests blockedUsers').lean(),
    ]);
    return {
      userId,
      interests: (viewerDoc as any)?.interests || [],
      followingIds: followingDocs.map((f: any) => f.following),
      blockedUserIds: (viewerDoc as any)?.blockedUsers || [],
    };
  }

  private rankContentItems(items: any[], viewerContext: ViewerContext): any[] {
    if (items.length === 0) return [];
    const scored = items
      .filter(p => !p.isDeleted)
      .map(post => {
        const features = featureService.extractFeatures(post, viewerContext);
        return scoringService.scoreForYouCandidate(post, features);
      });
    scored.sort((a, b) => b.finalScore - a.finalScore);
    const diversified = diversityService.enforceCreatorDiversity(scored);
    return diversified.map(c => c.post);
  }

  async search(userId: Types.ObjectId, query: string, limit = 10, shouldRecord = true) {
    const q = query.trim();
    if (!q) return { users: [], posts: [], reels: [], stories: [], hashtags: [] };

    if (shouldRecord) {
      await this.record(userId, q);
    }
    const pageSize = Math.min(limit, 25);
    const normalized = normalizeSearchToken(q);
    const prefixRange = buildPrefixRange(q);
    const isHashtagQuery = q.startsWith('#');
    const contentTerm = normalizeSearchText(q.replace(/^#/, ''));
    const contentFilter = isHashtagQuery || !contentTerm
      ? { hashtags: normalized }
      : { $text: { $search: contentTerm } };
    const userFilter = prefixRange
      ? { $or: [{ searchUsername: prefixRange }, { searchFullName: prefixRange }] }
      : {};
    const hashtagFilter = prefixRange
      ? { $or: [{ tag: prefixRange }, { slug: prefixRange }] }
      : {};

    const viewerContext = await this.buildViewerContext(userId);

    const [users, posts, reels, stories, hashtags] = await Promise.all([
      User.find(userFilter)
        .select('_id username fullName profilePhoto bio')
        .sort({ searchUsername: 1, _id: 1 })
        .limit(pageSize)
        .lean(),
      Post.find({ isDeleted: false, visibility: 'public', ...contentFilter })
        .populate('user', '_id username fullName profilePhoto')
        .sort(isHashtagQuery ? { views: -1, _id: -1 } : { score: { $meta: 'textScore' }, views: -1, _id: -1 })
        .limit(pageSize * 3)
        .lean(),
      Post.find({ isDeleted: false, visibility: 'public', mediaType: 'video', ...contentFilter })
        .populate('user', '_id username fullName profilePhoto')
        .sort(isHashtagQuery ? { views: -1, _id: -1 } : { score: { $meta: 'textScore' }, views: -1, _id: -1 })
        .limit(pageSize * 3)
        .lean(),
      Story.find({ isDeleted: false, isArchived: false, expiresAt: { $gt: new Date() }, ...contentFilter })
        .populate('user', '_id username fullName profilePhoto')
        .sort(isHashtagQuery ? { createdAt: -1, _id: -1 } : { score: { $meta: 'textScore' }, createdAt: -1, _id: -1 })
        .limit(pageSize)
        .lean(),
      Hashtag.find(hashtagFilter)
        .sort({ engagementScore: -1, followersCount: -1 })
        .limit(pageSize)
        .lean(),
    ]);

    return {
      users,
      posts: this.rankContentItems(posts.slice(0, pageSize * 2), viewerContext).slice(0, pageSize),
      reels: this.rankContentItems(reels.slice(0, pageSize * 2), viewerContext).slice(0, pageSize),
      stories,
      hashtags: hashtags.map(withHashtagCountAliases),
    };
  }

  async autocomplete(userId: Types.ObjectId, query: string, limit = 8) {
    const q = normalizeSearchToken(query);
    const cacheVersion = await cacheService.getNamespaceVersion('search:autocomplete', userId.toString());
    const cacheKey = `search:autocomplete:v${cacheVersion}:${userId}:${q}:${limit}`;
    const cached = await cacheService.getJson(cacheKey);
    if (cached) return cached;

    const prefixRange = buildPrefixRange(q);
    const [users, hashtags, recent] = await Promise.all([
      User.find(prefixRange ? { searchUsername: prefixRange } : {})
        .select('_id username fullName profilePhoto')
        .sort({ searchUsername: 1, _id: 1 })
        .limit(limit)
        .lean(),
      Hashtag.find(prefixRange ? { tag: prefixRange } : {})
        .sort({ engagementScore: -1, followersCount: -1 })
        .limit(limit)
        .lean(),
      RecentSearch.find({ userId, ...(prefixRange ? { normalizedQuery: prefixRange } : {}) })
        .sort({ updatedAt: -1 })
        .limit(limit)
        .lean(),
    ]);

    const result = { users, hashtags: hashtags.map(withHashtagCountAliases), recent };
    await cacheService.setJson(cacheKey, result, CACHE_TTL.SEARCH_AUTOCOMPLETE);
    return result;
  }

  async trending(userId: Types.ObjectId, limit = 10) {
    const cacheKey = `search:trending:${userId.toString()}:${limit}`;
    const cached = await cacheService.getJson(cacheKey);
    if (cached) return cached;

    const viewerContext = await this.buildViewerContext(userId);
    const pageSize = Math.min(limit, 25);

    const [hashtags, reels, posts, creators] = await Promise.all([
      Hashtag.find({ isTrending: true }).sort({ engagementScore: -1 }).limit(pageSize).lean(),
      // Candidate pool for trending reels — gather before ranking
      Post.find({ isDeleted: false, visibility: 'public', isReel: true })
        .populate('user', '_id username fullName profilePhoto')
        .sort({ views: -1 })
        .limit(pageSize * 3)
        .lean(),
      // Candidate pool for trending posts
      Post.find({ isDeleted: false, visibility: 'public' })
        .populate('user', '_id username fullName profilePhoto')
        .sort({ views: -1 })
        .limit(pageSize * 3)
        .lean(),
      // Trending Creators: verified or high followers
      User.find({ isVerified: true })
        .select('_id username fullName profilePhoto followersCount')
        .sort({ followersCount: -1, _id: -1 })
        .limit(pageSize)
        .lean(),
    ]);

    const rankedReels = this.rankContentItems(reels, viewerContext).slice(0, pageSize);
    const rankedPosts = this.rankContentItems(posts, viewerContext).slice(0, pageSize);

    const result = {
      hashtags: hashtags.map(withHashtagCountAliases),
      reels: rankedReels,
      posts: rankedPosts,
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
    await cacheService.bumpNamespaceVersion('search:autocomplete', userId.toString());
  }

  async record(userId: Types.ObjectId, query: string) {
    const normalizedQuery = normalizeSearchToken(query);
    await RecentSearch.findOneAndUpdate(
      { userId, normalizedQuery, targetType: 'query', targetId: null },
      { $set: { query: query.trim(), normalizedQuery, targetType: 'query', targetId: null } },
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
