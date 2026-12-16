import { Types } from 'mongoose';
import { IPost } from '../posts/posts.interface';

export interface RankingFeatures {
  watchRatio: number;          // 0.0 - 1.0
  completionRatio: number;     // 0.0 - 1.0
  watchScore: number;          // Combined watch score
  engagementRate: number;      // Bayesian smoothed
  sharesScore: number;         // Log-scaled shares
  bookmarksScore: number;      // Log-scaled bookmarks
  followScore: number;         // 0.0 or 1.0 — explicit binary follow signal
  relationshipScore: number;   // 0.0 - 1.0 affinity
  freshnessScore: number;      // 0.0 - 1.0 exponential decay
  interestScore: number;       // 0.0 - 1.0 topic overlap
  viewScore: number;           // Log-normalized view scale
  negativeMultiplier: number;  // 0.15 - 1.0
  isColdStart: boolean;        // True if post views < threshold
}

export interface ScoredCandidate {
  post: any;
  features: RankingFeatures;
  baseScore: number;
  finalScore: number;
  isExploration: boolean;
  /**
   * True for the safe discovery tail added only after the primary feed pool is
   * exhausted. Consumers still receive the normal post contract; this flag is
   * used internally to keep those items behind primary recommendations.
   */
  isFallback?: boolean;
  debugDetails?: Record<string, number>;
}

export interface ViewerContext {
  userId: Types.ObjectId;
  interests: string[];
  followingIds: Types.ObjectId[];
  followingSet?: ReadonlySet<string>;
  blockedUserIds: Types.ObjectId[];
  recentWatchedPostIds?: string[];
  recentWatchedAuthorIds?: string[];
}

export interface RankingQueryOptions {
  cursor?: string;
  limit?: number;
  seed?: number;
  postId?: string;
  includeDebug?: boolean;
}

export interface RankedResultItem {
  post: any;
  _rankingDebug?: Record<string, number>;
}

export interface RankedResponse {
  items: any[];
  nextCursor: string | null;
  hasMore: boolean;
  resetRequired?: true;
}

export interface TrendingHashtagResult {
  tag: string;
  velocityScore: number;
  recentViews: number;
  recentPosts: number;
  isTrending: boolean;
}
