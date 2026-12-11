import crypto from 'crypto';
import { Types } from 'mongoose';
import { Follow } from '../follow/follow.schema';
import { User } from '../auth/auth.schema';
import Post from '../posts/posts.schema';
import { buildMediaContract } from '../posts/media-contract';
import { RANKING_CONFIG } from './ranking.config';
import { candidateService } from './candidate.service';
import { featureService } from './feature.service';
import { scoringService } from './scoring.service';
import { diversityService } from './diversity.service';
import { ViewerContext, RankedResponse, RankingQueryOptions, ScoredCandidate } from './ranking.interface';
import { eligibilityService } from './eligibility.service';
import { cacheKeys, cacheService } from '../../shared/services/cache.service';
import logger from '../../shared/logger';

type FeedType = 'for-you' | 'following' | 'friends';

interface FeedSession {
  feedType: FeedType;
  seed: number;
  postIds: string[];
  createdAt: string;
  exhausted?: boolean;
  followingPrimaryIds?: string[];
}

interface ParsedCursor {
  seed: number;
  index: number;
  sessionId?: string;
}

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
    const cursorState = this.parseCursor(query.cursor, query.seed, 'for-you');
    const { seed } = cursorState;
    const isAnonymous = !userId;
    const cacheUserId = isAnonymous ? 'anonymous' : userId!.toString();
    const cacheVersion = await cacheService.getNamespaceVersion('feed', cacheUserId);
    const targetPostIdStr = query.postId && Types.ObjectId.isValid(query.postId) ? query.postId : undefined;
    const cacheKey = `ranking:foryou:a${RANKING_CONFIG.feedAlgorithmVersion}:v${cacheVersion}:${cacheUserId}:${targetPostIdStr ? `post:${targetPostIdStr}:` : ''}${query.cursor || `seed:${seed}`}:${limit}`;

    if (!includeDebug) {
      const cached = await cacheService.getJson(cacheKey);
      if (cached) return cached as RankedResponse;
    }

    // Build viewer context (anonymous users get empty context → global popularity ranking
    const viewerContext = await this.buildViewerContext(userId);

    if (!includeDebug && cursorState.sessionId) {
      const sessionPage = await this.getFeedSessionPage(
        'for-you',
        cacheUserId,
        cursorState,
        userId,
        viewerContext,
        limit
      );
      if (sessionPage) {
        await cacheService.setJson(cacheKey, sessionPage, RANKING_CONFIG.cacheTtl.forYou);
        return sessionPage;
      }
    }

    // If a specific target post was requested (e.g. viewing post from profile into Home), fetch and score it
    let initialScored: ScoredCandidate | null = null;
    if (targetPostIdStr) {
      try {
        const initialPost = await Post.findOne({
          _id: new Types.ObjectId(targetPostIdStr),
          isDeleted: false,
        })
          .populate('user', '_id username fullName profilePhoto')
          .populate('sound', '_id title artist audioUrl duration')
          .lean();

        if (
          initialPost &&
          eligibilityService.isPostEligible(
            initialPost,
            userId ?? undefined,
            viewerContext.followingIds,
            viewerContext.blockedUserIds
          )
        ) {
          const features = featureService.extractFeatures(initialPost, viewerContext);
          initialScored = scoringService.scoreForYouCandidate(initialPost, features, includeDebug);
        }
      } catch (err) {
        logger.warn('Failed to load initial post for ranking feed:', err);
      }
    }

    const excludedIds = [
      ...(viewerContext.recentWatchedPostIds || []),
      ...(targetPostIdStr ? [targetPostIdStr] : []),
    ];

    // 1. Bounded Candidate Generation (partitioned: fresh 50%, popular 30%, interest 20%)
    const candidates = await candidateService.getForYouCandidates(
      userId,
      viewerContext.interests,
      viewerContext.followingIds,
      viewerContext.blockedUserIds,
      excludedIds,
      RANKING_CONFIG.candidateLimits.forYou
    );

    // A user can exhaust the normal pool simply by watching every recent or
    // highly-ranked post. Reintroduce eligible discovery content as a lower
    // priority tail instead of returning an empty feed. We intentionally do
    // not exclude watch history from the fallback: it is appended only after
    // the normal, unseen pool and is therefore never allowed to displace it.
    const fallbackCandidates = candidates.length >= limit + 1
      ? []
      : this.rotateFallbackCandidates(
          await this.getLowPriorityFallbackCandidates(
            userId,
            viewerContext,
            candidates.map((post) => post._id.toString()),
            Math.max(limit + 1 - candidates.length, 0)
          ),
          'for-you',
          seed
        );

    if (candidates.length === 0 && fallbackCandidates.length === 0 && !initialScored) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    // 2. Feature Extraction + Scoring
    const scored = candidates.map(post => {
      const features = featureService.extractFeatures(post, viewerContext);
      return scoringService.scoreForYouCandidate(post, features, includeDebug);
    });
    const fallbackScored = fallbackCandidates.map(post => ({
      ...scoringService.scoreForYouCandidate(
        post,
        featureService.extractFeatures(post, viewerContext),
        includeDebug
      ),
      isFallback: true,
    }));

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

    // 5. Creator & media-type diversity controls across the whole ranked session
    const diversified = diversityService.enforceCreatorDiversity(merged);
    const hashtagDiversified = diversityService.enforceHashtagDiversity(diversified);
    let finalList = this.deduplicateRankedCandidates(
      diversityService.enforceMediaTypeDiversity(hashtagDiversified)
    );

    // Keep the fallback behind primary recommendations even if an old post's
    // historical engagement score is high. It exists to keep the feed useful,
    // not to displace current personalized recommendations.
    finalList = this.deduplicateRankedCandidates([...finalList, ...fallbackScored]);

    if (initialScored) {
      const initialId = initialScored.post._id.toString();
      finalList = [
        initialScored,
        ...finalList.filter((c) => c.post._id.toString() !== initialId),
      ];
    }

    // 6. Persist ranked IDs in a short-lived feed session and paginate by index.
    // If a v2 session cursor expired before continuation, start the rebuilt,
    // recent-watch-suppressed list at zero rather than applying a stale index
    // to a different candidate set.
    const pageStartIndex = cursorState.sessionId ? 0 : cursorState.index;
    const result = await this.paginateRankedCandidates(
      'for-you',
      cacheUserId,
      seed,
      pageStartIndex,
      limit,
      finalList,
      userId,
      includeDebug
    );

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
    const cursorState = this.parseCursor(query.cursor, query.seed, 'following');
    const { seed } = cursorState;
    const cacheUserId = userId ? userId.toString() : 'anonymous';
    const cacheVersion = await cacheService.getNamespaceVersion('feed', cacheUserId);
    const repostVersion = await cacheService.getNamespaceVersion('reposts', 'global');
    const cacheKey = `ranking:following:r${repostVersion}:a${RANKING_CONFIG.feedAlgorithmVersion}:v${cacheVersion}:${cacheUserId}:${query.cursor || `seed:${seed}`}:${limit}`;

    // Anonymous users have no Following list
    if (!userId) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    if (!includeDebug) {
      const cached = await cacheService.getJson(cacheKey);
      if (cached) return cached as RankedResponse;
    }

    const viewerContext = await this.buildViewerContext(userId);

    if (!includeDebug && cursorState.sessionId) {
      const sessionPage = await this.getFeedSessionPage(
        'following',
        cacheUserId,
        cursorState,
        userId,
        viewerContext,
        limit
      );
      if (sessionPage) {
        await cacheService.setJson(cacheKey, sessionPage, RANKING_CONFIG.cacheTtl.following);
        return sessionPage;
      }
    }

    // 1. Bounded following candidates
    const candidates = await candidateService.getFollowingCandidates(
      userId,
      viewerContext.followingIds,
      viewerContext.blockedUserIds,
      viewerContext.recentWatchedPostIds || [],
      RANKING_CONFIG.candidateLimits.following
    );

    // Following content remains first. When the account follows nobody or
    // every followed post has been consumed, use the same safe, low-priority
    // discovery tail so the Friends/Following feed does not go blank.
    const fallbackCandidates = candidates.length >= limit + 1
      ? []
      : this.rotateFallbackCandidates(
          await this.getLowPriorityFallbackCandidates(
            userId,
            viewerContext,
            candidates.map((post) => post._id.toString()),
            Math.max(limit + 1 - candidates.length, 0)
          ),
          'following',
          seed
        );

    if (candidates.length === 0 && fallbackCandidates.length === 0) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    // 2. Score with following weights
    const scored = candidates.map(post => {
      const features = featureService.extractFeatures(post, viewerContext);
      return scoringService.scoreFollowingCandidate(post, features, includeDebug);
    });
    const fallbackScored = fallbackCandidates.map(post => ({
      ...scoringService.scoreForYouCandidate(
        post,
        featureService.extractFeatures(post, viewerContext),
        includeDebug
      ),
      isFallback: true,
    }));

    // 3. Sort
    scored.sort((a, b) => Number(!!b.post.repostedByFollowed) - Number(!!a.post.repostedByFollowed) || b.finalScore - a.finalScore);

    // 4. Diversity (creator saturation still matters even in following feed)
    const diversified = diversityService.enforceCreatorDiversity(scored);
    const hashtagDiversified = this.deduplicateRankedCandidates(
      diversityService.enforceHashtagDiversity(diversified)
    );
    const rankedCandidates = this.deduplicateRankedCandidates([
      ...hashtagDiversified,
      ...fallbackScored,
    ]);

    // 5. Persist ranked IDs in a short-lived feed session and paginate by index.
    const pageStartIndex = cursorState.sessionId ? 0 : cursorState.index;
    const result = await this.paginateRankedCandidates(
      'following',
      cacheUserId,
      seed,
      pageStartIndex,
      limit,
      rankedCandidates,
      userId,
      includeDebug
    );

    if (!includeDebug) {
      await cacheService.setJson(cacheKey, result, RANKING_CONFIG.cacheTtl.following);
    }

    return result;
  }

  /**
   * Friends is a separate relationship feed: mutual follows first, then the
   * safe discovery tail only when there are not enough friend posts.
   */
  async getFriendsFeed(
    userId: Types.ObjectId | null | undefined,
    query: RankingQueryOptions
  ): Promise<RankedResponse> {
    if (!userId) return { items: [], nextCursor: null, hasMore: false };

    const limit = Math.min(Number(query.limit) || 12, 30);
    const includeDebug = query.includeDebug === true;
    const cursorState = this.parseCursor(query.cursor, query.seed, 'friends');
    const { seed } = cursorState;
    const cacheUserId = userId.toString();
    const cacheVersion = await cacheService.getNamespaceVersion('feed', cacheUserId);
    const cacheKey = `ranking:friends:a${RANKING_CONFIG.feedAlgorithmVersion}:v${cacheVersion}:${cacheUserId}:${query.cursor || `seed:${seed}`}:${limit}`;

    if (!includeDebug) {
      const cached = await cacheService.getJson(cacheKey);
      if (cached) return cached as RankedResponse;
    }

    const viewerContext = await this.buildViewerContext(userId);
    if (!includeDebug && cursorState.sessionId) {
      const sessionPage = await this.getFeedSessionPage('friends', cacheUserId, cursorState, userId, viewerContext, limit);
      if (sessionPage) {
        await cacheService.setJson(cacheKey, sessionPage, RANKING_CONFIG.cacheTtl.following);
        return sessionPage;
      }
    }

    const candidates = await candidateService.getFriendsCandidates(
      userId,
      viewerContext.followingIds,
      viewerContext.blockedUserIds,
      viewerContext.recentWatchedPostIds || [],
      RANKING_CONFIG.candidateLimits.following
    );
    const fallbackCandidates = candidates.length >= limit + 1
      ? []
      : this.rotateFallbackCandidates(
          await this.getLowPriorityFallbackCandidates(
            userId,
            viewerContext,
            candidates.map((post) => post._id.toString()),
            Math.max(limit + 1 - candidates.length, 0)
          ),
          'friends',
          seed
        );

    if (candidates.length === 0 && fallbackCandidates.length === 0) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    const primary = candidates
      .map(post => scoringService.scoreFollowingCandidate(post, featureService.extractFeatures(post, viewerContext), includeDebug))
      .sort((a, b) => b.finalScore - a.finalScore);
    const friendsRanked = this.deduplicateRankedCandidates(
      diversityService.enforceHashtagDiversity(diversityService.enforceCreatorDiversity(primary))
    );
    const fallbackRanked = fallbackCandidates.map(post => ({
      ...scoringService.scoreForYouCandidate(post, featureService.extractFeatures(post, viewerContext), includeDebug),
      isFallback: true,
    }));

    const result = await this.paginateRankedCandidates(
      'friends', cacheUserId, seed, cursorState.sessionId ? 0 : cursorState.index, limit,
      this.deduplicateRankedCandidates([...friendsRanked, ...fallbackRanked]), userId, includeDebug
    );
    if (!includeDebug) await cacheService.setJson(cacheKey, result, RANKING_CONFIG.cacheTtl.following);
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
      recentWatchedPostIds: [],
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

      // Build recently watched post IDs from newest watch-history entries.
      // WatchHistoryRepository inserts newest entries at position 0.
      const watchHistory = (userDoc as any)?.watchHistory || [];
      const recentWatchedPostIds: string[] = watchHistory
        .slice(0, RANKING_CONFIG.feedSession.recentWatchSuppressionLimit)
        .map((w: any) => w.postId?.toString())
        .filter(Boolean);
      const recentWatchedAuthorIds = await this.resolveRecentWatchedAuthorIds(
        recentWatchedPostIds.slice(0, RANKING_CONFIG.feedSession.recentCreatorAffinityLimit)
      );

      return {
        userId,
        interests,
        followingIds,
        blockedUserIds,
        recentWatchedPostIds,
        recentWatchedAuthorIds,
      };
    } catch (err) {
      logger.warn(`[RankingService] buildViewerContext failed for ${userId?.toString() ?? 'anonymous'}, using empty context:`, err);
      return emptyContext;
    }
  }

  private async getFeedSessionPage(
    feedType: FeedType,
    cacheUserId: string,
    cursorState: ParsedCursor,
    userId: Types.ObjectId | null | undefined,
    viewerContext: ViewerContext,
    limit: number
  ): Promise<RankedResponse | null> {
    if (!cursorState.sessionId) return null;

    const session = await cacheService.getJson<FeedSession>(
      this.getFeedSessionKey(feedType, cacheUserId, cursorState.sessionId)
    );
    if (!session || session.feedType !== feedType) return null;

    // Ranked recommendations are finite. Extend either feed with eligible
    // low-priority discovery content before returning its final page. Primary
    // followed content is always ranked first when it exists.
    const required = cursorState.index + limit + 1;
    if (!session.exhausted && session.postIds.length < required) {
      const fallbackLimit = Math.max(50, required - session.postIds.length);
      const fallback = this.rotateFallbackCandidates(await candidateService.getForYouFallbackCandidates(
        userId,
        viewerContext.followingIds,
        viewerContext.blockedUserIds,
        [...session.postIds, ...(viewerContext.recentWatchedPostIds || [])],
        fallbackLimit
      ), feedType, session.seed);
      const known = new Set(session.postIds);
      for (const post of fallback) {
        const id = post?._id?.toString();
        if (id && !known.has(id)) {
          known.add(id);
          session.postIds.push(id);
        }
      }
      if (fallback.length < fallbackLimit) session.exhausted = true;
      await cacheService.setJson(this.getFeedSessionKey(feedType, cacheUserId, cursorState.sessionId), session, this.getFeedSessionTtl(feedType));
    }

    const pageIds = session.postIds.slice(cursorState.index, cursorState.index + limit + 1);
    const candidates = await candidateService.getCandidatesByIds(
      pageIds,
      userId,
      viewerContext.followingIds,
      viewerContext.blockedUserIds
    );

    const followingPrimary = new Set(session.followingPrimaryIds || []);
    const pageItems = candidates.filter((post: any) => {
      if (feedType !== 'following' || !followingPrimary.has(String(post._id))) return true;
      const authorId = String(post.user?._id || post.user);
      return viewerContext.followingIds.some(id => String(id) === authorId) || (post.visibility === 'public' && !!post.repostedByFollowed);
    }).slice(0, limit);
    const hasMore = session.postIds.length > cursorState.index + limit;
    const nextCursor = hasMore
      ? this.buildSessionCursor(feedType, cursorState.sessionId, session.seed, cursorState.index + limit)
      : null;

    return {
      items: pageItems.map((post) => this.formatRankedPost(post, userId)),
      nextCursor,
      hasMore,
    };
  }

  /**
   * Fetch safe discovery candidates after the normal pool has run out. The
   * exclusion list only contains posts already selected for this response or
   * session; recent watch history is intentionally not included so a long-time
   * user can still receive a low-priority feed rather than an empty one.
   */
  private async getLowPriorityFallbackCandidates(
    userId: Types.ObjectId | null | undefined,
    viewerContext: ViewerContext,
    excludedPostIds: string[],
    limit: number
  ): Promise<any[]> {
    if (limit <= 0) return [];

    return candidateService.getForYouFallbackCandidates(
      userId,
      viewerContext.followingIds,
      viewerContext.blockedUserIds,
      excludedPostIds,
      limit
    );
  }

  /** Give each feed a stable, distinct discovery-tail order for its session. */
  private rotateFallbackCandidates(candidates: any[], feedType: FeedType, seed: number): any[] {
    if (candidates.length < 2) return candidates;

    const digest = crypto.createHash('sha256').update(`${feedType}:${seed}`).digest();
    const offset = digest.readUInt32BE(0) % candidates.length;
    return [...candidates.slice(offset), ...candidates.slice(0, offset)];
  }

  private async paginateRankedCandidates(
    feedType: FeedType,
    cacheUserId: string,
    seed: number,
    startIndex: number,
    limit: number,
    candidates: any[],
    userId: Types.ObjectId | null | undefined,
    includeDebug: boolean
  ): Promise<RankedResponse> {
    const pageItems = candidates.slice(startIndex, startIndex + limit + 1);
    const hasMore = pageItems.length > limit;
    const items = hasMore ? pageItems.slice(0, limit) : pageItems;

    let nextCursor: string | null = null;
    if (hasMore) {
      if (includeDebug) {
        nextCursor = this.buildLegacyCursor(seed, startIndex + limit);
      } else {
        const sessionId = crypto.randomUUID();
        await this.storeFeedSession(
          feedType,
          cacheUserId,
          sessionId,
          seed,
          candidates.map((candidate) => candidate.post._id.toString()),
          feedType === 'following' ? candidates.filter((candidate) => !candidate.isFallback).map((candidate) => candidate.post._id.toString()) : undefined
        );
        nextCursor = this.buildSessionCursor(feedType, sessionId, seed, startIndex + limit);
      }
    }

    const responseItems = items.map(c => {
      const formatted = this.formatRankedPost(c.post, userId);
      if (includeDebug && c.debugDetails) {
        return { ...formatted, _rankingDebug: c.debugDetails };
      }
      return formatted;
    });

    return { items: responseItems, nextCursor, hasMore };
  }

  private async storeFeedSession(
    feedType: FeedType,
    cacheUserId: string,
    sessionId: string,
    seed: number,
    postIds: string[],
    followingPrimaryIds?: string[]
  ) {
    const session: FeedSession = {
      feedType,
      seed,
      postIds,
      followingPrimaryIds,
      createdAt: new Date().toISOString(),
    };

    await cacheService.setJson(
      this.getFeedSessionKey(feedType, cacheUserId, sessionId),
      session,
      this.getFeedSessionTtl(feedType)
    );
  }

  private getFeedSessionKey(feedType: FeedType, cacheUserId: string, sessionId: string) {
    return cacheKeys.feedSession(feedType, cacheUserId, sessionId);
  }

  private getFeedSessionTtl(feedType: FeedType) {
    const ttl = feedType === 'for-you' ? RANKING_CONFIG.cacheTtl.forYou : RANKING_CONFIG.cacheTtl.following;
    return Math.max(ttl, RANKING_CONFIG.feedSession.minTtlSeconds);
  }

  private async resolveRecentWatchedAuthorIds(postIds: string[]): Promise<string[]> {
    const objectIds = [...new Set(postIds)]
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));

    if (objectIds.length === 0) return [];

    const posts = await Post.find({ _id: { $in: objectIds } })
      .select('user')
      .lean();

    return [...new Set(
      posts
        .map((post: any) => (post.user?._id || post.user)?.toString())
        .filter(Boolean)
    )];
  }

  private deduplicateRankedCandidates<T extends { post: any }>(candidates: T[]): T[] {
    const seen = new Set<string>();
    const result: T[] = [];

    for (const candidate of candidates) {
      const id = candidate.post?._id?.toString();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      result.push(candidate);
    }

    return result;
  }

  private parseCursor(cursor: string | undefined, seed: number | undefined, feedType: FeedType): ParsedCursor {
    const fallbackSeed = seed ?? Math.floor(Math.random() * 1000000);
    if (!cursor) {
      return { seed: fallbackSeed, index: 0 };
    }

    try {
      const decoded = Buffer.from(cursor, 'base64').toString('utf-8');

      try {
        const payload = JSON.parse(decoded);
        if (
          payload?.v === 2 &&
          payload?.t === feedType &&
          typeof payload.sid === 'string' &&
          Number.isFinite(Number(payload.i)) &&
          Number.isFinite(Number(payload.s))
        ) {
          return {
            seed: Number(payload.s),
            index: Math.max(0, Number(payload.i)),
            sessionId: payload.sid,
          };
        }
      } catch {
        // Fall through to legacy seed:offset parsing.
      }

      const [cursorSeed, offset] = decoded.split(':').map(Number);
      return {
        seed: Number.isFinite(cursorSeed) ? cursorSeed : fallbackSeed,
        index: Number.isFinite(offset) ? Math.max(0, offset) : 0,
      };
    } catch {
      return { seed: fallbackSeed, index: 0 };
    }
  }

  private buildSessionCursor(feedType: FeedType, sessionId: string, seed: number, index: number): string {
    return Buffer.from(
      JSON.stringify({ v: 2, t: feedType, sid: sessionId, s: seed, i: index }),
      'utf-8'
    ).toString('base64');
  }

  private buildLegacyCursor(seed: number, offset: number): string {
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
    const mediaAsset = buildMediaContract(post);

    const { likes: _l, bookmarks: _b, reposts: _r, comments: _c, notInterestedBy: _n, viewedBy: _v, ...rest } = post;

    return {
      ...rest,
      mediaAsset,
      thumbnail: mediaAsset.thumbnailUrl,
      likesCount,
      commentsCount,
      bookmarksCount,
      sharesCount: typeof post.sharesCount === 'number' ? post.sharesCount : 0,
      viewsCount: typeof post.views === 'number' ? post.views : (typeof post.viewsCount === 'number' ? post.viewsCount : 0),
      isLiked,
      isBookmarked,
      isReposted: userIdStr ? (post.reposts || []).some((id: any) => String(id) === userIdStr) : false,
      repostsCount: (post.reposts || []).length,
      isCommentAllowed: post.allowComments ?? true,
      allowComments: post.allowComments ?? true,
    };
  }
}

export const rankingService = new RankingService();
