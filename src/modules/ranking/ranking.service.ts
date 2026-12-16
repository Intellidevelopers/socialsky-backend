import { recentPostIds } from '../watch-history/watch-history.repository';
import { recordHomePage } from './home.metrics';
import { feedPage } from './feed-page';
import { env } from '../../config/env';
import { publicReserve, reserveVersion } from './public-reserve';
import crypto from 'crypto';
import { Types } from 'mongoose';
import { Follow } from '../follow/follow.schema';
import { User } from '../auth/auth.schema';
import Post from '../posts/posts.schema';
import { RANKING_CONFIG } from './ranking.config';
import { candidateService, scoreProjection } from './candidate.service';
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
  primaryIds?: string[];
  reserve?: string;
}

interface ParsedCursor {
  seed: number;
  index: number;
  sessionId?: string;
  invalid?: boolean;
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
    const limit = Math.min(Math.max(Math.floor(Number(query.limit) || 12), 1), 30);
    const includeDebug = query.includeDebug === true;
    const cursorState = this.parseCursor(query.cursor, query.seed, 'for-you');
    const { seed } = cursorState;
    const isAnonymous = !userId;
    const cacheUserId = isAnonymous ? 'anonymous' : userId!.toString();
    const targetPostIdStr = query.postId && Types.ObjectId.isValid(query.postId) ? query.postId : undefined;
    if (cursorState.invalid) return this.reset();
    if (cursorState.sessionId) {
      return this.getFeedSessionPage('for-you', cacheUserId, cursorState, userId, limit);
    }
    const started = performance.now();
    const viewerContext = await this.buildViewerContext(userId);

    // If a specific target post was requested (e.g. viewing post from profile into Home), fetch and score it
    let initialScored: ScoredCandidate | null = null;
    if (targetPostIdStr) {
      try {
        const initialPost = await Post.findOne({
          _id: new Types.ObjectId(targetPostIdStr),
          isDeleted: false,
        }, scoreProjection(userId)).lean();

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

    const scoring = performance.now();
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

    let finalList = this.deduplicateRankedCandidates(
      diversityService.orderForYou(scored, limit, isAnonymous)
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
    return this.paginateRankedCandidates(
      'for-you',
      cacheUserId,
      seed,
      cursorState.index,
      limit,
      finalList,
      userId,
      includeDebug,
      viewerContext.followingIds,
      !query.cursor && userId && !includeDebug
        ? { excludedIds, started, scoringMs: performance.now() - scoring } : undefined
    );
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
    const limit = Math.min(Math.max(Math.floor(Number(query.limit) || 12), 1), 30);
    const includeDebug = query.includeDebug === true;
    const cursorState = this.parseCursor(query.cursor, query.seed, 'following');
    const { seed } = cursorState;
    const cacheUserId = userId ? userId.toString() : 'anonymous';
    if (!userId) return { items: [], nextCursor: null, hasMore: false };
    if (cursorState.invalid) return this.reset();
    if (cursorState.sessionId) {
      return this.getFeedSessionPage('following', cacheUserId, cursorState, userId, limit);
    }
    const viewerContext = await this.buildViewerContext(userId);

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
    return this.paginateRankedCandidates(
      'following',
      cacheUserId,
      seed,
      cursorState.index,
      limit,
      rankedCandidates,
      userId,
      includeDebug,
      viewerContext.followingIds
    );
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

    const limit = Math.min(Math.max(Math.floor(Number(query.limit) || 12), 1), 30);
    const includeDebug = query.includeDebug === true;
    const cursorState = this.parseCursor(query.cursor, query.seed, 'friends');
    const { seed } = cursorState;
    const cacheUserId = userId.toString();
    if (cursorState.invalid) return this.reset();
    if (cursorState.sessionId) {
      return this.getFeedSessionPage('friends', cacheUserId, cursorState, userId, limit);
    }
    const viewerContext = await this.buildViewerContext(userId);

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

    return this.paginateRankedCandidates(
      'friends', cacheUserId, seed, cursorState.index, limit,
      this.deduplicateRankedCandidates([...friendsRanked, ...fallbackRanked]), userId, includeDebug, viewerContext.followingIds
    );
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

    const [followingDocs, userDoc, recentIds] = await Promise.all([
      Follow.find({ follower: userId }).select('following').lean(),
      User.findById(userId, {
        interests: 1, blockedUsers: 1, watchHistoryMigrated: 1,
        watchHistory: { $cond: [
          '$watchHistoryMigrated', [],
          { $slice: [{ $ifNull: ['$watchHistory', []] }, RANKING_CONFIG.feedSession.recentWatchSuppressionLimit] },
        ] },
      } as Record<string, unknown>).lean(),
      recentPostIds(userId, RANKING_CONFIG.feedSession.recentWatchSuppressionLimit),
    ]);

    const followingIds: Types.ObjectId[] = followingDocs.map((f: any) => f.following);
    const interests: string[] = (userDoc as any)?.interests || [];
    const blockedUserIds: Types.ObjectId[] = (userDoc as any)?.blockedUsers || [];

    // Before online conversion only a bounded slice of the old array is needed.
    const recentWatchedPostIds = userDoc?.watchHistoryMigrated || recentIds.length
      ? recentIds : (userDoc?.watchHistory || []).map(row => String(row.postId));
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
  }

  private reset(): RankedResponse {
    return { items: [], nextCursor: null, hasMore: false, resetRequired: true };
  }

  private async getFeedSessionPage(
    feedType: FeedType, cacheUserId: string, cursor: ParsedCursor,
    userId: Types.ObjectId | null | undefined, limit: number
  ): Promise<RankedResponse> {
    const sessionId = cursor.sessionId!;
    const key = this.getFeedSessionKey(feedType, cacheUserId, sessionId);
    const session = await cacheService.getJson<FeedSession>(key);
    // Never apply an offset to a rebuilt list. Another process or an expired
    // session signals refresh to the client while preserving its current rows.
    if (!session || session.feedType !== feedType || session.seed !== cursor.seed
        || cursor.index >= session.postIds.length) return this.reset();

    if (session.reserve && (!env.RANKING_PUBLIC_RESERVE || session.reserve !== reserveVersion)) return this.reset();

    // Continuations do not rescore. Fetch broad context only for a tail extension.
    const following = userId && feedType === 'following' && session.primaryIds?.length
      ? await Follow.find({ follower: userId }).select('following').lean() : [];
    const primary = feedType === 'for-you' ? undefined : {
      kind: feedType, ids: new Set(session.primaryIds), followingIds: following.map(edge => edge.following),
    };
    let page = await feedPage(session.postIds, cursor.index, limit, userId, primary);
    if (!page.hasMore && !session.exhausted && session.postIds.length < RANKING_CONFIG.feedSession.maxIds) {
      const length = session.postIds.length;
      const extended = await cacheService.getOrSet(key + ':extend:' + length, async () => {
        const latest = await cacheService.getJson<FeedSession>(key);
        if (!latest || latest.postIds.length !== length || latest.exhausted) return latest;
        const count = Math.min(50, RANKING_CONFIG.feedSession.maxIds - length);
        const context = await this.buildViewerContext(userId);
        const tail = this.rotateFallbackCandidates(await this.getLowPriorityFallbackCandidates(
          userId, context, [...latest.postIds, ...(context.recentWatchedPostIds || [])], count
        ), feedType, latest.seed);
        latest.postIds = [...new Set([...latest.postIds, ...tail.map(row => String(row._id))])];
        latest.exhausted = tail.length < count || latest.postIds.length >= RANKING_CONFIG.feedSession.maxIds;
        await cacheService.setJson(key, latest, this.getFeedSessionTtl(feedType));
        return latest;
      }, 0);
      if (extended && extended.postIds.length > length) {
        const more = await feedPage(extended.postIds, length, limit - page.items.length, userId);
        page = { ...more, items: [...page.items, ...more.items] };
      }
    }
    return {
      items: page.items, hasMore: page.hasMore,
      nextCursor: page.hasMore ? this.buildSessionCursor(feedType, sessionId, session.seed, page.next) : null,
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
    includeDebug: boolean,
    followingIds: Types.ObjectId[],
    home?: { excludedIds: string[]; started: number; scoringMs: number }
  ): Promise<RankedResponse> {
    const ids = candidates.map(row => String(row.post._id));
    const primaryIds = feedType === 'for-you' ? undefined
      : candidates.filter(row => !row.isFallback).map(row => String(row.post._id));
    const primary = feedType === 'for-you' ? undefined : { kind: feedType, ids: new Set(primaryIds), followingIds };
    let page = await feedPage(ids, startIndex, limit, userId, primary);
    const initial = page.items.length;
    const eligible = !page.hasMore && initial < limit;
    let refillMs: number | undefined;
    let failed = false;
    let reserve: string | undefined;
    // A saturated friends-only or blocked window can lose all its rows at
    // the eligibility gate. Preserve every original winner, then try once.
    if (env.RANKING_PUBLIC_RESERVE && home && eligible) {
      const start = performance.now();
      const seen = new Set([...ids, ...home.excludedIds]);
      try {
        const extra = (await publicReserve()).filter(id => !seen.has(id));
        if (extra.length) {
          // Cached IDs are never authorization. Re-read current permissions,
          // media and feedback on the same path as ordinary feed results.
          const more = await feedPage(extra, 0, limit - page.items.length, userId);
          page = { items: [...page.items, ...more.items], hasMore: more.hasMore, next: ids.length + more.next };
          ids.push(...extra);
          reserve = reserveVersion;
        }
      } catch {
        // A failed optional refill must not discard the original page.
        failed = true;
        logger.warn('Public ranking reserve unavailable');
      }
      refillMs = performance.now() - start;
    }
    if (includeDebug) {
      const details = new Map(candidates.map(row => [String(row.post._id), row.debugDetails]));
      for (const item of page.items) item._rankingDebug = details.get(String(item._id));
    }
    let nextCursor: string | null = null;
    if (page.hasMore) {
      if (includeDebug) {
        nextCursor = this.buildLegacyCursor(seed, page.next);
      } else {
        const sessionId = crypto.randomUUID();
        const session: FeedSession = { feedType, seed, postIds: ids, primaryIds, reserve, createdAt: new Date().toISOString() };
        await cacheService.setJson(this.getFeedSessionKey(feedType, cacheUserId, sessionId),
          session, this.getFeedSessionTtl(feedType));
        nextCursor = this.buildSessionCursor(feedType, sessionId, seed, page.next);
      }
    }
    if (home) recordHomePage({
      limit, initial, eligible, delivered: page.items.length, failed,
      scoringMs: home.scoringMs, serviceMs: performance.now() - home.started, refillMs,
    });
    return { items: page.items, nextCursor, hasMore: page.hasMore };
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
    const fallbackSeed = Number.isSafeInteger(Number(seed)) ? Number(seed) : Math.floor(Math.random() * 1000000);
    if (!cursor) return { seed: fallbackSeed, index: 0 };
    const invalid = { seed: fallbackSeed, index: 0, invalid: true };
    if (typeof cursor !== 'string' || cursor.length > 512) return invalid;
    try {
      const decoded = Buffer.from(cursor, 'base64').toString('utf8');
      if (/^-?\d+:\d+$/.test(decoded)) {
        const [legacySeed, index] = decoded.split(':').map(Number);
        return Number.isSafeInteger(legacySeed) && Number.isSafeInteger(index)
          ? { seed: legacySeed, index } : invalid;
      }
      const payload = JSON.parse(decoded);
      return payload?.v === 2 && payload.t === feedType && typeof payload.sid === 'string'
        && /^[a-f0-9-]{36}$/.test(payload.sid) && Number.isSafeInteger(payload.i) && payload.i > 0
        && Number.isSafeInteger(payload.s)
        ? { seed: payload.s, index: payload.i, sessionId: payload.sid } : invalid;
    } catch {
      return invalid;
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

}

export const rankingService = new RankingService();
