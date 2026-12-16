import { RANKING_CONFIG } from './ranking.config';
import { RankingFeatures, ViewerContext } from './ranking.interface';

export class FeatureService {
  /**
   * Extract and normalize mathematical features from candidate post & viewer context.
   */
  extractFeatures(post: any, context: ViewerContext): RankingFeatures {
    const views = Math.max(post.views || 0, 0);
    const duration = Math.max(post.mediaDuration || 15, 1);
    const totalWatchTime = Math.max(post.totalWatchTimeSeconds || 0, 0);
    const completedViews = Math.max(post.completedViews || 0, 0);

    // 1. Watch Time & Completion Ratio (clamped to [0, 1])
    let watchRatio = 0.5; // Neutral default for unviewed/image
    let completionRatio = 0.0;

    if (post.mediaType === 'video' && views > 0) {
      const expectedTotalSeconds = duration * views;
      watchRatio = Math.min(Math.max(totalWatchTime / expectedTotalSeconds, 0), 1.0);
      completionRatio = Math.min(Math.max(completedViews / views, 0), 1.0);
    } else if (post.mediaType !== 'video') {
      watchRatio = 0.75; // Images and text posts receive standard reading expectation
      completionRatio = 0.75;
    }

    const watchScore = 0.60 * watchRatio + 0.40 * completionRatio;

    // 2. Bayesian Smoothed Engagement Rate
    const likes = post.likesCount ?? post.likes?.length ?? 0;
    const comments = post.commentsCount ?? (Array.isArray(post.comments)
      ? post.comments.filter((c: any) => !c.isDeleted).length
      : 0);
    const bookmarks = post.bookmarksCount ?? post.bookmarks?.length ?? 0;
    const shares = post.sharesCount || 0;

    const weightedInteractions = likes * 1.0 + comments * 2.0 + bookmarks * 2.5 + shares * 3.5;
    const prior = RANKING_CONFIG.smoothing.priorEngagement * RANKING_CONFIG.smoothing.priorObservations;
    const smoothedDenominator = views + RANKING_CONFIG.smoothing.priorObservations;
    const engagementRate = Math.min((weightedInteractions + prior) / smoothedDenominator, 1.0);

    // 3. Logarithmic Scaling for Shares & Bookmarks
    const sharesScore = Math.min(Math.log10(1 + shares) / 3.0, 1.0); // 1000 shares = 1.0
    const bookmarksScore = Math.min(Math.log10(1 + bookmarks) / 3.0, 1.0);

    // 4. Logarithmic Normalization for Views
    const viewScore = Math.min(
      Math.log10(1 + views) / Math.log10(1 + RANKING_CONFIG.referenceViews),
      1.0
    );

    // 5. Relationship Affinity Score
    const authorIdStr = post.user?._id?.toString() || post.user?.toString();
    // Contexts are request-local and immutable for the lifetime of a rank pass.
    context.followingSet ??= new Set(context.followingIds.map(String));
    const isFollowed = context.followingSet.has(authorIdStr);
    const hasRecentlyWatchedAuthor = context.recentWatchedAuthorIds?.includes(authorIdStr) ?? false;

    // Explicit binary follow signal (spec #8)
    const followScore = isFollowed ? 1.0 : 0.0;

    // Graduated relationship affinity (0.0 - 1.0)
    let relationshipScore = isFollowed ? 0.70 : 0.10;
    if (hasRecentlyWatchedAuthor) {
      relationshipScore = Math.min(relationshipScore + 0.20, 1.0);
    }

    // 6. Exponential Freshness Decay: exp(-ageHours / tau)
    const createdAt = post.createdAt ? new Date(post.createdAt).getTime() : Date.now();
    const ageHours = Math.max((Date.now() - createdAt) / (1000 * 60 * 60), 0);
    const freshnessScore = Math.exp(-ageHours / RANKING_CONFIG.freshnessTauHours);

    // 7. Interest Match Score
    const postHashtags = (post.hashtags || []).map((h: string) => h.toLowerCase());
    const matchedInterests = postHashtags.filter((h: string) =>
      context.interests.some(i => i.toLowerCase() === h)
    );
    const interestScore = Math.min(matchedInterests.length * 0.35, 1.0);

    // 8. Negative Signals Dampener
    const notInterestedCount = post.notInterestedCount ?? post.notInterestedBy?.length ?? 0;
    const negativePenalty = Math.min(
      notInterestedCount * RANKING_CONFIG.penalties.notInterested,
      RANKING_CONFIG.penalties.maxNegativeDampening
    );
    const negativeMultiplier = 1.0 - negativePenalty;

    // 9. Cold Start Status (< 100 views)
    const isColdStart = views < RANKING_CONFIG.exploration.coldStartThreshold;

    return {
      watchRatio,
      completionRatio,
      watchScore,
      engagementRate,
      sharesScore,
      bookmarksScore,
      followScore,
      relationshipScore,
      freshnessScore,
      interestScore,
      viewScore,
      negativeMultiplier,
      isColdStart,
    };
  }
}

export const featureService = new FeatureService();
