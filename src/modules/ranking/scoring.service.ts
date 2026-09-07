import { RANKING_CONFIG } from './ranking.config';
import { RankingFeatures, ScoredCandidate } from './ranking.interface';

export class ScoringService {
  /**
   * Deterministic mathematical scoring for For You feed candidates.
   */
  scoreForYouCandidate(
    post: any,
    features: RankingFeatures,
    includeDebug = false
  ): ScoredCandidate {
    const w = RANKING_CONFIG.weights;

    // Base score calculation from weighted linear combination of normalized features
    let baseScore =
      w.watch * features.watchScore +
      w.completion * features.completionRatio +
      w.engagement * features.engagementRate +
      w.share * features.sharesScore +
      w.bookmark * features.bookmarksScore +
      w.follow * features.followScore +
      w.relationship * features.relationshipScore +
      w.freshness * features.freshnessScore +
      w.interest * features.interestScore;

    // Cold-start exploration boost for new posts (< 100 views)
    let isExploration = false;
    if (features.isColdStart) {
      baseScore = Math.max(baseScore, RANKING_CONFIG.exploration.coldStartBoost * features.freshnessScore);
      isExploration = true;
    }

    // Apply negative feedback multiplier
    const finalScore = baseScore * features.negativeMultiplier;

    const debugDetails = includeDebug
      ? {
          watchScore: Math.round(features.watchScore * 1000) / 1000,
          completionRatio: Math.round(features.completionRatio * 1000) / 1000,
          engagementRate: Math.round(features.engagementRate * 1000) / 1000,
          followScore: Math.round(features.followScore * 1000) / 1000,
          relationshipScore: Math.round(features.relationshipScore * 1000) / 1000,
          freshnessScore: Math.round(features.freshnessScore * 1000) / 1000,
          interestScore: Math.round(features.interestScore * 1000) / 1000,
          negativeMultiplier: Math.round(features.negativeMultiplier * 1000) / 1000,
          baseScore: Math.round(baseScore * 1000) / 1000,
          finalScore: Math.round(finalScore * 1000) / 1000,
        }
      : undefined;

    return {
      post,
      features,
      baseScore,
      finalScore,
      isExploration,
      debugDetails,
    };
  }

  /**
   * Deterministic scoring for Following feed candidates.
   * Emphasizes recency, direct relationship, and engagement.
   */
  scoreFollowingCandidate(
    post: any,
    features: RankingFeatures,
    includeDebug = false
  ): ScoredCandidate {
    const w = RANKING_CONFIG.followingWeights;

    const baseScore =
      w.recency * features.freshnessScore +
      w.watch * features.watchScore +
      w.engagement * features.engagementRate +
      w.relationship * features.relationshipScore;

    const finalScore = baseScore * features.negativeMultiplier;

    return {
      post,
      features,
      baseScore,
      finalScore,
      isExploration: false,
      debugDetails: includeDebug ? { finalScore } : undefined,
    };
  }

  /**
   * Deterministic scoring for Hashtag discovery.
   */
  scoreHashtagCandidate(
    post: any,
    features: RankingFeatures,
    relevance = 1.0,
    includeDebug = false
  ): ScoredCandidate {
    const w = RANKING_CONFIG.hashtagWeights;

    const baseScore =
      w.watch * features.watchScore +
      w.completion * features.completionRatio +
      w.engagement * features.engagementRate +
      w.share * features.sharesScore +
      w.freshness * features.freshnessScore +
      w.relevance * relevance;

    const finalScore = baseScore * features.negativeMultiplier;

    return {
      post,
      features,
      baseScore,
      finalScore,
      isExploration: false,
      debugDetails: includeDebug ? { finalScore } : undefined,
    };
  }
}

export const scoringService = new ScoringService();
