import { publicPost } from '../../shared/services/public-post';
import { filterVisiblePosts, filterPeople, idOf, requireVisiblePost } from '../../shared/services/audience.service';
﻿import { Types } from 'mongoose';
import { Follow } from '../follow/follow.schema';
import Post from '../posts/posts.schema';
import { User } from '../auth/auth.schema';
import { RANKING_CONFIG } from './ranking.config';
import { featureService } from './feature.service';
import { scoringService } from './scoring.service';
import { diversityService } from './diversity.service';
import { eligibilityService } from './eligibility.service';
import { ViewerContext, RankedResponse } from './ranking.interface';
import { cacheService } from '../../shared/services/cache.service';
import logger from '../../shared/logger';

interface RecommendedCreator {
  user: any;
  affinityScore: number;
  sharedInterests: string[];
  followersCount?: number;
  contentQuality?: number;
}

export class RecommendationService {
  async dismissRecommendedCreator(viewerId: Types.ObjectId, creatorId: string): Promise<void> {
    if (!Types.ObjectId.isValid(creatorId)) {
      const error: any = new Error('Invalid creator ID');
      error.statusCode = 400;
      throw error;
    }

    await User.findByIdAndUpdate(viewerId, {
      $addToSet: { dismissedSuggestions: new Types.ObjectId(creatorId) },
    });
  }

  /**
   * Recommend creators the viewer might want to follow.
   * Signals: mutual connections (follows-of-follows), interest overlap, content quality.
   */
  private creators(viewer: Types.ObjectId, rows: RecommendedCreator[]) {
    return filterPeople(String(viewer), rows, row => idOf(row.user), true);
  }

  async getRecommendedCreators(
    viewerId: Types.ObjectId,
    limit = 10
  ): Promise<RecommendedCreator[]> {
    const cacheKey = `ranking:rec:creators:${viewerId.toString()}:${limit}`;
    const viewerDoc = await User.findById(viewerId).select('interests blockedUsers dismissedSuggestions').lean();
    const dismissedIds = ((viewerDoc as any)?.dismissedSuggestions || []).map((id: any) => id.toString());
    const cached = await cacheService.getJson(cacheKey);
    if (cached) {
      return this.creators(viewerId, (cached as RecommendedCreator[]).filter((creator) => !dismissedIds.includes(creator.user._id.toString())));
    }

    // Fetch viewer data
    const viewerFollowing = await Follow.find({ follower: viewerId }).select('following').lean();

    const followingIds = viewerFollowing.map((f: any) => f.following.toString());
    const viewerInterests: string[] = (viewerDoc as any)?.interests || [];
    const blockedIds = ((viewerDoc as any)?.blockedUsers || []).map((id: any) => id.toString());

    if (followingIds.length === 0) {
      // Cold-start: return globally popular creators not already followed
      const popularCreators = await this.getPopularCreators(viewerId, [...blockedIds, ...dismissedIds], limit);
      await cacheService.setJson(cacheKey, popularCreators, RANKING_CONFIG.cacheTtl.recommendations);
      return this.creators(viewerId, popularCreators);
    }

    // Fetch 2nd-degree connections (follows-of-follows)
    const secondDegreeFollows = await Follow.find({
      follower: { $in: followingIds },
      following: {
        $nin: [
          ...followingIds,
          viewerId.toString(),
          ...blockedIds,
          ...dismissedIds,
        ],
      },
    })
      .select('following')
      .limit(200)
      .lean();

    // Tally 2nd-degree connection frequencies (mutual signal strength)
    const connectionFreq = new Map<string, number>();
    for (const f of secondDegreeFollows) {
      const idStr = f.following.toString();
      connectionFreq.set(idStr, (connectionFreq.get(idStr) || 0) + 1);
    }

    if (connectionFreq.size === 0) {
      const popularCreators = await this.getPopularCreators(viewerId, [...blockedIds, ...dismissedIds], limit);
      await cacheService.setJson(cacheKey, popularCreators, RANKING_CONFIG.cacheTtl.recommendations);
      return this.creators(viewerId, popularCreators);
    }

    // Fetch candidate creator profiles
    const candidateIds = Array.from(connectionFreq.keys()).slice(0, 50);
    const [candidateUsers, candidatePostStats] = await Promise.all([
      User.find({ _id: { $in: candidateIds } })
        .select('_id username fullName profilePhoto interests bio')
        .lean(),
      // Average recent content quality
      Post.aggregate([
        {
          $match: {
            user: { $in: candidateIds.map(id => new Types.ObjectId(id)) },
            isDeleted: false,
            visibility: 'public',
            createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
          },
        },
        {
          $group: {
            _id: '$user',
            avgViews: { $avg: '$views' },
            avgLikes: { $avg: { $size: { $ifNull: ['$likes', []] } } },
            postCount: { $sum: 1 },
          },
        },
      ]),
    ]);

    const postStatsMap = new Map<string, any>();
    for (const stat of candidatePostStats) {
      postStatsMap.set(stat._id.toString(), stat);
    }

    // Score each candidate creator
    const scored: RecommendedCreator[] = candidateUsers.map((user: any) => {
      const idStr = user._id.toString();
      const mutualCount = connectionFreq.get(idStr) || 0;

      // Mutual connection score (normalized, log scale)
      const mutualScore = Math.min(Math.log10(1 + mutualCount) / 2, 1.0);

      // Interest overlap score
      const creatorInterests: string[] = (user.interests || []).map((i: string) => i.toLowerCase());
      const sharedInterests = viewerInterests.filter(i =>
        creatorInterests.includes(i.toLowerCase())
      );
      const interestScore = Math.min(sharedInterests.length * 0.3, 1.0);

      // Content quality prior
      const stats = postStatsMap.get(idStr);
      const qualityScore = stats
        ? Math.min(
            (Math.log10(1 + (stats.avgViews || 0)) / 6 + Math.log10(1 + (stats.avgLikes || 0)) / 4) /
              2,
            1.0
          )
        : 0;

      const w = RANKING_CONFIG.recommendationWeights;
      const affinityScore =
        w.creatorAffinity * mutualScore +
        w.interestOverlap * interestScore +
        w.qualityPrior * qualityScore;

      return {
        user,
        affinityScore,
        sharedInterests,
        contentQuality: qualityScore,
      };
    });

    // Sort by affinity score descending
    scored.sort((a, b) => b.affinityScore - a.affinityScore);
    const result = scored.slice(0, limit);

    await cacheService.setJson(cacheKey, result, RANKING_CONFIG.cacheTtl.recommendations);
    return this.creators(viewerId, result);
  }

  /**
   * Recommend posts related to ones the viewer recently engaged with.
   * Used for "More like this" or sidebar recommendations.
   */
  async getRecommendedContent(
    viewerId: Types.ObjectId,
    referencePostId: string,
    limit = 10
  ): Promise<any[]> {
    await requireVisiblePost(String(viewerId), referencePostId);
    const cacheKey = `ranking:rec:content:${viewerId}:${referencePostId}:${limit}`;
    const cached = await cacheService.getJson(cacheKey);
    if (cached) return (await filterVisiblePosts(String(viewerId), cached as any[])).map(post => publicPost(post, String(viewerId)));

    const refPost = await Post.findById(referencePostId)
      .select('hashtags user mediaType sound')
      .lean();

    if (!refPost) return [];

    const refHashtags = (refPost as any).hashtags || [];
    const refAuthorId = (refPost as any).user?.toString();
    const refSoundId = (refPost as any).sound?.toString();

    // Find candidates with shared hashtags, sound, or creator context
    const filter: any = {
      _id: { $ne: new Types.ObjectId(referencePostId) },
      isDeleted: false,
      visibility: 'public',
      mediaProcessingStatus: { $in: ['ready', 'none'] },
    };

    const $or: any[] = [];
    if (refHashtags.length > 0) $or.push({ hashtags: { $in: refHashtags } });
    if (refSoundId) $or.push({ sound: new Types.ObjectId(refSoundId) });
    if ($or.length > 0) filter.$or = $or;

    const candidates = await Post.find(filter)
      .populate('user', '_id username fullName profilePhoto')
      .populate('sound', '_id title artist audioUrl duration source')
      .sort({ views: -1, createdAt: -1 })
      .limit(RANKING_CONFIG.candidateLimits.recommendations)
      .lean();

    const [viewerFollowing, viewerDoc] = await Promise.all([
      Follow.find({ follower: viewerId }).select('following').lean(),
      User.findById(viewerId).select('interests blockedUsers').lean(),
    ]);

    const followingIds = viewerFollowing.map((f: any) => f.following);
    const blockedIds = ((viewerDoc as any)?.blockedUsers || []);
    const viewerContext: ViewerContext = {
      userId: viewerId,
      interests: (viewerDoc as any)?.interests || [],
      followingIds,
      blockedUserIds: blockedIds,
    };

    const scored = candidates
      .filter(post =>
        eligibilityService.isPostEligible(post, viewerId, followingIds, blockedIds)
      )
      .map(post => {
        const features = featureService.extractFeatures(post, viewerContext);
        return scoringService.scoreForYouCandidate(post, features);
      });

    scored.sort((a, b) => b.finalScore - a.finalScore);
    const diversified = diversityService.enforceCreatorDiversity(scored);
    const result = diversified.slice(0, limit).map(c => c.post);

    await cacheService.setJson(cacheKey, result, RANKING_CONFIG.cacheTtl.recommendations);
    return (await filterVisiblePosts(String(viewerId), result)).map(post => publicPost(post, String(viewerId)));
  }

  private async getPopularCreators(
    viewerId: Types.ObjectId,
    blockedIds: string[],
    limit: number
  ): Promise<RecommendedCreator[]> {
    const viewerIdStr = viewerId.toString();

    const topCreators = await Post.aggregate([
      {
        $match: {
          isDeleted: false,
          visibility: 'public',
          createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
        },
      },
      {
        $group: {
          _id: '$user',
          avgViews: { $avg: '$views' },
          postCount: { $sum: 1 },
          avgLikes: { $avg: { $size: { $ifNull: ['$likes', []] } } },
        },
      },
      {
        $addFields: {
          qualityScore: {
            $add: [
              { $divide: [{ $log10: { $add: ['$avgViews', 1] } }, 6] },
              { $divide: [{ $log10: { $add: ['$avgLikes', 1] } }, 4] },
            ],
          },
        },
      },
      { $sort: { qualityScore: -1 } },
      { $limit: limit * 3 },
    ]);

    const candidateIds = topCreators
      .map(c => c._id.toString())
      .filter(id => id !== viewerIdStr && !blockedIds.includes(id))
      .slice(0, limit * 2);

    const users = await User.find({ _id: { $in: candidateIds } })
      .select('_id username fullName profilePhoto interests bio')
      .lean();

    return users.slice(0, limit).map((user: any) => ({
      user,
      affinityScore: 0.5,
      sharedInterests: [],
    }));
  }
}

export const recommendationService = new RecommendationService();
