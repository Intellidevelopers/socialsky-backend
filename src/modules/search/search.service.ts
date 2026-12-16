import { publicPost } from '../../shared/services/public-post';
import { visiblePostIds, filterPeople, idOf } from '../../shared/services/audience.service';
import { Types, PipelineStage } from 'mongoose';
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

// Both tabs use the same sorted candidate pool. Sort IDs and tie-breakers
// once, then take independent windows so image-heavy matches cannot crowd
// out the first videos. Hydrate just the union of both windows.
export function contentPipeline(filter: Record<string, unknown>, byTag: boolean, size: number): PipelineStage[] {
  return [
    { $match: { isDeleted: false, visibility: 'public', ...filter } },
    { $project: { mediaType: 1, views: 1, ...(!byTag && { score: { $meta: 'textScore' } }) } },
    { $sort: byTag ? { views: -1, _id: -1 } : { score: -1, views: -1, _id: -1 } },
    { $facet: {
      posts: [{ $limit: size }],
      reels: [{ $match: { mediaType: 'video' } }, { $limit: size }],
    } },
  ];
}

async function contentCandidates(filter: Record<string, unknown>, byTag: boolean, size: number) {
  const [result] = await Post.aggregate(contentPipeline(filter, byTag, size));
  const ids = [...new Set<string>([...result.posts, ...result.reels].map(idOf))];
  if (!ids.length) return { posts: [], reels: [] };
  const rows = await Post.find({ _id: { $in: ids }, isDeleted: false, visibility: 'public' })
    .populate('user', '_id username fullName profilePhoto').lean();
  const byId = new Map(rows.map(row => [idOf(row), row]));
  const ordered = (window: any[]) => window.map(item => byId.get(idOf(item))).filter(Boolean);
  return { posts: ordered(result.posts), reels: ordered(result.reels) };
}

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

  private async deliver(userId: Types.ObjectId, result: any) {
    const viewer = String(userId);
    const posts = [...(result.posts || []), ...(result.reels || [])];
    const [allowed, people, stories] = await Promise.all([
      visiblePostIds(viewer, posts.map(idOf)),
      filterPeople(viewer, result.users || result.creators || [], idOf, true),
      filterPeople(viewer, result.stories || [], (story: any) => idOf(story.user), true),
    ]);
    const safe = { ...result };
    if (safe.users) safe.users = people;
    if (safe.creators) safe.creators = people;
    if (safe.stories) safe.stories = stories.map((story: any) => ({
      _id: story._id, user: story.user, type: story.type, mediaType: story.mediaType, mediaUrl: story.mediaUrl,
      thumbnailUrl: story.thumbnailUrl, text: story.text, backgroundGradient: story.backgroundGradient, textColor: story.textColor,
      duration: story.duration, createdAt: story.createdAt, expiresAt: story.expiresAt,
      isSeen: story.seenBy?.some((id: any) => String(id) === viewer) || false,
    }));
    for (const field of ['posts', 'reels']) {
      if (safe[field]) safe[field] = safe[field].filter((row: any) => allowed.has(idOf(row))).map((row: any) => publicPost(row, viewer));
    }
    return safe;
  }

  async search(userId: Types.ObjectId, query: string, limit = 10, shouldRecord = true) {
    const q = query.trim();
    if (!q) return { users: [], posts: [], reels: [], stories: [], hashtags: [] };

    if (shouldRecord) {
      await this.record(userId, q);
    }
    const pageSize = Math.max(1, Math.min(Math.trunc(limit) || 10, 25));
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

    const [users, { posts, reels }, stories, hashtags] = await Promise.all([
      User.find(userFilter)
        .select('_id username fullName profilePhoto bio')
        .sort({ searchUsername: 1, _id: 1 })
        .limit(pageSize)
        .lean(),
      contentCandidates(contentFilter, isHashtagQuery, pageSize * 2),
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

    return this.deliver(userId, {
      users,
      posts: this.rankContentItems(posts, viewerContext).slice(0, pageSize),
      reels: this.rankContentItems(reels, viewerContext).slice(0, pageSize),
      stories,
      hashtags: hashtags.map(withHashtagCountAliases),
    });
  }

  async autocomplete(userId: Types.ObjectId, query: string, limit = 8) {
    const q = normalizeSearchToken(query);
    const cacheVersion = await cacheService.getNamespaceVersion('search:autocomplete', userId.toString());
    const cacheKey = `search:autocomplete:v${cacheVersion}:${userId}:${q}:${limit}`;
    const cached = await cacheService.getJson(cacheKey);
    if (cached) return this.deliver(userId, cached);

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
    return this.deliver(userId, result);
  }

  async trending(userId: Types.ObjectId, limit = 10) {
    const cacheKey = `search:trending:${userId.toString()}:${limit}`;
    const cached = await cacheService.getJson(cacheKey);
    if (cached) return this.deliver(userId, cached);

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
    return this.deliver(userId, result);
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
