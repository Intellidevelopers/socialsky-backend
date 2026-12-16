import { Types } from 'mongoose';
import Post from '../posts/posts.schema';
import { Hashtag } from '../hashtags/hashtag.schema';
import { RANKING_CONFIG } from './ranking.config';
import { candidateService } from './candidate.service';
import { feedPage } from './feed-page';
import { featureService } from './feature.service';
import { scoringService } from './scoring.service';
import { diversityService } from './diversity.service';
import { ViewerContext, RankedResponse, TrendingHashtagResult } from './ranking.interface';
import { cacheService } from '../../shared/services/cache.service';
import logger from '../../shared/logger';

export class HashtagRankingService {
  /**
   * Fully ranked hashtag feed.
   * REPLACES raw Post.find(filter).sort({ _id: -1 }) in HashtagService.getFeed()
   *
   * Pipeline:
   *   DB candidates -> Eligibility filter -> Feature calculation -> Score -> Diversity -> Paginate
   */
  async getRankedHashtagFeed(
    tag: string,
    viewerContext: ViewerContext,
    cursor?: string,
    limit = 20,
    includeDebug = false,
    viewer?: Types.ObjectId
  ): Promise<RankedResponse & { hashtag: any }> {
    const normalizedTag = tag.trim().toLowerCase().replace(/^#/, '');
    const pageSize = Math.min(limit, 50);
    const cacheKey = ['ranking:hashtag', viewerContext.userId, normalizedTag, pageSize].join(':');
    // The public cursor is a post ID. Locate it in score order, never by
    // comparing Mongo IDs against a list sorted by a different key.
    const rank = async () => {
      const [hashtag, candidates] = await Promise.all([
        Hashtag.findOne({ $or: [{ tag: normalizedTag }, { slug: normalizedTag }] }).lean(),
        candidateService.getHashtagCandidates(normalizedTag, RANKING_CONFIG.candidateLimits.hashtag),
      ]);
      const scored = candidates.map(post => scoringService.scoreHashtagCandidate(
        post, featureService.extractFeatures(post, viewerContext), 1.0, includeDebug
      ));
      scored.sort((a, b) => b.finalScore - a.finalScore);
      const ranked = diversityService.enforceHashtagDiversity(diversityService.enforceCreatorDiversity(scored));
      const ids = [...new Set(ranked.map(item => String(item.post._id)))];
      return { hashtag, ids };
    };
    const { hashtag, ids } = includeDebug ? await rank()
      : await cacheService.getOrSet(cacheKey, rank, RANKING_CONFIG.cacheTtl.hashtag);
    const start = cursor ? ids.indexOf(cursor) + 1 : 0;
    const count = (hashtag?.postsCount || 0) + (hashtag?.reelsCount || 0);
    const info = hashtag ? { ...hashtag, postsCount: count, postCount: count, totalPostsCount: count } : null;
    if (cursor && start === 0) {
      return { hashtag: info, items: [], hasMore: false, nextCursor: null, resetRequired: true };
    }
    const { items, hasMore } = await feedPage(ids, start, pageSize, viewer);
    return { hashtag: info, items, hasMore, nextCursor: hasMore && items.length ? String(items[items.length - 1]._id) : null };
  }

  /**
   * Compute trend velocity for all active hashtags.
   *
   * Trend velocity formula:
   *   recentScore = recent24hViews + recent24hLikes*4 + recent24hComments*6 + recent24hPosts*3
   *   weeklyBaseline = weeklyEngagementBaseline (stored on hashtag doc)
   *   velocityScore = recentScore / max(weeklyBaseline, 10) * 100
   *
   * This ranks hashtags by acceleration (growth rate), not lifetime accumulation.
   * A tag with 10k lifetime posts but only 2 posts today loses to a tag with 100 posts
   * and 50 posts today (5x acceleration).
   */
  async recomputeTrendVelocity(): Promise<void> {
    const now = Date.now();
    const since24h = new Date(now - 24 * 60 * 60 * 1000);
    const since7d = new Date(now - 7 * 24 * 60 * 60 * 1000);

    // Compute 24h stats (recent velocity numerator)
    const recent24hStats = await Post.aggregate([
      {
        $match: {
          isDeleted: false,
          visibility: 'public',
          createdAt: { $gte: since24h },
          hashtags: { $exists: true, $ne: [] },
        },
      },
      { $unwind: '$hashtags' },
      {
        $group: {
          _id: '$hashtags',
          recentViews: { $sum: '$views' },
          recentLikes: { $sum: { $size: { $ifNull: ['$likes', []] } } },
          recentComments: { $sum: { $size: { $ifNull: ['$comments', []] } } },
          recentPosts: { $sum: 1 },
        },
      },
    ]);

    // Compute 7-day baseline (historical denominator)
    const weekly7dStats = await Post.aggregate([
      {
        $match: {
          isDeleted: false,
          visibility: 'public',
          createdAt: { $gte: since7d },
          hashtags: { $exists: true, $ne: [] },
        },
      },
      { $unwind: '$hashtags' },
      {
        $group: {
          _id: '$hashtags',
          weeklyViews: { $sum: '$views' },
          weeklyLikes: { $sum: { $size: { $ifNull: ['$likes', []] } } },
          weeklyComments: { $sum: { $size: { $ifNull: ['$comments', []] } } },
          weeklyPosts: { $sum: 1 },
        },
      },
    ]);

    const weeklyBaselineMap = new Map<string, number>();
    for (const w of weekly7dStats) {
      const baselineScore = w.weeklyViews + w.weeklyLikes * 4 + w.weeklyComments * 6 + w.weeklyPosts * 2;
      // Normalize to daily average (divide by 7)
      weeklyBaselineMap.set(w._id, Math.max(baselineScore / 7, 1));
    }

    // Reset all trending flags
    await Hashtag.updateMany({}, { $set: { isTrending: false } });

    const VELOCITY_TRENDING_THRESHOLD = 2.0; // 2x acceleration above baseline = trending

    for (const stat of recent24hStats) {
      const recentScore =
        stat.recentViews +
        stat.recentLikes * 4 +
        stat.recentComments * 6 +
        stat.recentPosts * 3;

      const dailyBaseline = weeklyBaselineMap.get(stat._id) ?? 10;
      const velocityScore = recentScore / dailyBaseline;
      const isTrending = velocityScore >= VELOCITY_TRENDING_THRESHOLD;

      await Hashtag.updateOne(
        { tag: stat._id },
        {
          $set: {
            engagementScore: recentScore,
            velocityScore: Math.round(velocityScore * 100) / 100,
            weeklyEngagementBaseline: dailyBaseline,
            lastTrendComputedAt: new Date(),
            isTrending,
          },
        }
      );
    }

    await cacheService.delPattern('hashtags:*', {
      reason: 'hashtag-trending-recompute',
      maxKeys: 5000,
    });
    await cacheService.delPattern('ranking:hashtag:*', {
      reason: 'hashtag-ranking-recompute',
      maxKeys: 5000,
    });
    logger.info('[HashtagRankingService] Trend velocity recomputed');
  }
}

export const hashtagRankingService = new HashtagRankingService();
