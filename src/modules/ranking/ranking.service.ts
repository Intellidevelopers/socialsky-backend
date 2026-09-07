import { Types } from 'mongoose';
import { Follow } from '../follow/follow.schema';
import { User } from '../auth/auth.schema';
import { RANKING_CONFIG } from './ranking.config';
import { candidateService } from './candidate.service';
import { featureService } from './feature.service';
import { scoringService } from './scoring.service';
import { diversityService } from './diversity.service';
import { ViewerContext, RankedResponse, RankingQueryOptions } from './ranking.interface';
import { cacheService } from '../../shared/services/cache.service';
import logger from '../../shared/logger';

export class RankingService {
  /**
   * Full For You pipeline.
   * DB → Bounded Candidate Generation → Feature Extraction → Scoring →
   * Diversity Controls → Exploration Injection → Cursor Pagination → Client
   *
   * Supports authenticated users get full personalization;
   * anonymous / undefined userId falls back to global popularity + freshness ranking.
   */
  async getForYouFeed(
    userId: Types.ObjectId | null | undefined,
    query: RankingQueryOptions
  ): Promise<RankedResponse> {
    const limit = Math.min(Number(query.limit) || 12, 30);
    const includeDebug = query.includeDebug === true;
    const { seed, offset } = this.parseCursor(query.cursor, query.seed);
    const isAnonymous = !userId;
    const cacheUserId = isAnonymous ? 'anonymous' : userId!.toString();
    const cacheKey = `ranking:foryou:${cacheUserId}:${seed}:${offset}:${limit}`;

    if (!includeDebug) {
      const cached = await cacheService.getJson(cacheKey);
      if (cached) return cached as RankedResponse;
    }

    // Build viewer context (anonymous users get empty context → global popularity ranking
    const viewerContext = await this.buildViewerContext(userId);

    // 1. Bounded Candidate Generation (partitioned: fresh 50%, popular 30%, interest 20%)
    const candidates = await candidateService.getForYouCandidates(
      userId,
      viewerContext.interests,
      viewerContext.followingIds,
      viewerContext.blockedUserIds,
      RANKING_CONFIG.candidateLimits.forYou
    );

    if (candidates.length === 0) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    // 2. Feature Extraction + Scoring
    const scored = candidates.map(post => {
      const features = featureService.extractFeatures(post, viewerContext);
      return scoringService.scoreForYouCandidate(post, features, includeDebug);
    });

    // 3. Sort by final score descending
    scored.sort((a, b) => b.finalScore - a.finalScore);

    // 4. Exploration Injection: intersperse cold-start discovery posts
    //    (skip exploration injection for anonymous to keep anon feeds)
    const explorationItems = scored.filter(c => c.isExploration);
    const mainItems = scored.filter(c => !c.isExploration);

    const exploreSlots = isAnonymous
      ? 0
      : Math.floor(limit * RANKING_CONFIG.exploration.rate);
    const mainSlots = limit - exploreSlots;

    // Build interleaved list: inject exploration items every ~10 positions
    const merged: typeof scored = [];
    let mainIdx = 0;
    let exploreIdx = 0;
    let slot = 0;

    while (merged.length < scored.length && (mainIdx < mainItems.length || exploreIdx < explorationItems.length)) {
      if (slot % 10 === 9 && exploreIdx < explorationItems.length && exploreSlots > 0) {
        merged.push(explorationItems[exploreIdx++]);
      } else if (mainIdx < mainItems.length) {
        merged.push(mainItems[mainIdx++]);
      } else if (exploreIdx < explorationItems.length) {
        merged.push(explorationItems[exploreIdx++]);
      } else {
        break;
      }
      slot++;
    }

    // 5. Apply cursor offset for pagination stability
    const cursorOffset = offset;
    const pageCandidates = merged.slice(cursorOffset);

    // 6. Creator & media-type diversity controls
    const diversified = diversityService.enforceCreatorDiversity(pageCandidates);
    const hashtagDiversified = diversityService.enforceHashtagDiversity(diversified);
    const finalList = diversityService.enforceMediaTypeDiversity(hashtagDiversified);

    // 7. Paginate
    const pageItems = finalList.slice(0, limit + 1);
    const hasMore = pageItems.length > limit;
    const items = hasMore ? pageItems.slice(0, limit) : pageItems;

    const nextCursor = hasMore ? this.buildCursor(seed, cursorOffset + limit) : null;

    const responseItems = items.map(c => {
      const formatted = this.formatRankedPost(c.post, userId);
      if (includeDebug && c.debugDetails) {
        return { ...formatted, _rankingDebug: c.debugDetails };
      }
      return formatted;
    });

    const result: RankedResponse = { items: responseItems, nextCursor, hasMore };

    if (!includeDebug) {
      await cacheService.setJson(cacheKey, result, RANKING_CONFIG.cacheTtl.forYou);
    }

    return result;
  }

  /**
   * Full Following feed pipeline.
   * Prioritizes recency + relationship + watch quality from followed creators only.
   * Returns empty result for anonymous (non-authenticated) users.
   */
  async getFollowingFeed(
    userId: Types.ObjectId | null | undefined,
    query: RankingQueryOptions
  ): Promise<RankedResponse> {
    const limit = Math.min(Number(query.limit) || 12, 30);
    const includeDebug = query.includeDebug === true;
    const { seed, offset } = this.parseCursor(query.cursor, query.seed);
    const cacheUserId = userId ? userId.toString() : 'anonymous';
    const cacheKey = `ranking:following:${cacheUserId}:${seed}:${offset}:${limit}`;

    // Anonymous users have no Following list
    if (!userId) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    if (!includeDebug) {
      const cached = await cacheService.getJson(cacheKey);
      if (cached) return cached as RankedResponse;
    }

    const viewerContext = await this.buildViewerContext(userId);

    if (viewerContext.followingIds.length === 0) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    // 1. Bounded following candidates
    const candidates = await candidateService.getFollowingCandidates(
      userId,
      viewerContext.followingIds,
      viewerContext.blockedUserIds,
      RANKING_CONFIG.candidateLimits.following
    );

    if (candidates.length === 0) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    // 2. Score with following weights
    const scored = candidates.map(post => {
      const features = featureService.extractFeatures(post, viewerContext);
      return scoringService.scoreFollowingCandidate(post, features, includeDebug);
    });

    // 3. Sort
    scored.sort((a, b) => b.finalScore - a.finalScore);

    // 4. Cursor offset
    const pageCandidates = scored.slice(offset);

    // 5. Diversity (creator saturation still matters even in following feed)
    const diversified = diversityService.enforceCreatorDiversity(pageCandidates);
    const hashtagDiversified = diversityService.enforceHashtagDiversity(diversified);

    // 6. Paginate
    const pageItems = hashtagDiversified.slice(0, limit + 1);
    const hasMore = pageItems.length > limit;
    const items = hasMore ? pageItems.slice(0, limit) : pageItems;

    const nextCursor = hasMore ? this.buildCursor(seed, offset + limit) : null;

    const responseItems = items.map(c => {
      const formatted = this.formatRankedPost(c.post, userId);
      if (includeDebug && c.debugDetails) {
        return { ...formatted, _rankingDebug: c.debugDetails };
      }
      return formatted;
    });

    const result: RankedResponse = { items: responseItems, nextCursor, hasMore };

    if (!includeDebug) {
      await cacheService.setJson(cacheKey, result, RANKING_CONFIG.cacheTtl.following);
    }

    return result;
  }

  /**
   * Build the complete ViewerContext for a user.
   * Fetches following list, interests, blocked users, and recently watched creator IDs.
   * For anonymous (null/undefined) userId, returns an empty global context.
   */
  private async buildViewerContext(userId: Types.ObjectId | null | undefined): Promise<ViewerContext> {
    const emptyContext: ViewerContext = {
      userId: new Types.ObjectId(),
      interests: [],
      followingIds: [],
      blockedUserIds: [],
      recentWatchedAuthorIds: [],
    };

    if (!userId) return emptyContext;

    try {
      const [followingDocs, userDoc] = await Promise.all([
        Follow.find({ follower: userId }).select('following').lean(),
        User.findById(userId).select('interests blockedUsers watchHistory').lean(),
      ]);

      const followingIds: Types.ObjectId[] = followingDocs.map((f: any) => f.following);
      const interests: string[] = (userDoc as any)?.interests || [];
      const blockedUserIds: Types.ObjectId[] = (userDoc as any)?.blockedUsers || [];

      // Build recently-watched author IDs from watch history (last 20)
      const watchHistory = (userDoc as any)?.watchHistory || [];
      const recentWatchedPostIds: string[] = watchHistory
        .slice(-20)
        .map((w: any) => w.postId?.toString())
        .filter(Boolean);

      return {
        userId,
        interests,
        followingIds,
        blockedUserIds,
        recentWatchedAuthorIds: recentWatchedPostIds,
      };
    } catch (err) {
      logger.warn(`[RankingService] buildViewerContext failed for ${userId?.toString() ?? 'anonymous'}, using empty context:`, err);
      return emptyContext;
    }
  }

  private parseCursor(
    cursor?: string,
    seed?: number
  ): { seed: number; offset: number } {
    if (!cursor) {
      return { seed: seed ?? Math.floor(Math.random() * 1000000), offset: 0 };
    }
    try {
      const decoded = Buffer.from(cursor, 'base64').toString('utf-8');
      const [s, o] = decoded.split(':').map(Number);
      return { seed: s, offset: o };
    } catch {
      return { seed: seed ?? Math.floor(Math.random() * 1000000), offset: 0 };
    }
  }

  private buildCursor(seed: number, offset: number): string {
    return Buffer.from(`${seed}:${offset}`, 'utf-8').toString('base64');
  }

  private formatRankedPost(post: any, requestingUserId: Types.ObjectId | null | undefined): any {
    const userIdStr = requestingUserId ? requestingUserId.toString() : '';
    const likes: any[] = Array.isArray(post.likes) ? post.likes : [];
    const bookmarks: any[] = Array.isArray(post.bookmarks) ? post.bookmarks : [];
    const comments: any[] = Array.isArray(post.comments) ? post.comments : [];

    const likesCount = likes.length;
    const bookmarksCount = bookmarks.length;
    const commentsCount = comments.filter((c: any) => !c?.isDeleted).length;
    const isLiked = userIdStr ? likes.some((id: any) => (id?._id || id)?.toString() === userIdStr) : false;
    const isBookmarked = userIdStr ? bookmarks.some((id: any) => (id?._id || id)?.toString() === userIdStr) : false;

    const { likes: _l, bookmarks: _b, comments: _c, notInterestedBy: _n, viewedBy: _v, ...rest } = post;

    return {
      ...rest,
      likesCount,
      commentsCount,
      bookmarksCount,
      sharesCount: typeof post.sharesCount === 'number' ? post.sharesCount : 0,
      viewsCount: typeof post.views === 'number' ? post.views : (typeof post.viewsCount === 'number' ? post.viewsCount : 0),
      isLiked,
      isBookmarked,
      isCommentAllowed: post.allowComments ?? true,
      allowComments: post.allowComments ?? true,
    };
  }
}

export const rankingService = new RankingService();
