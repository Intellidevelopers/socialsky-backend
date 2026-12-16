/**
 * CENTRAL RANKING CONFIGURATION
 * All scoring weights, decay parameters, smoothing priors, and diversity limits
 * are centralized here. Never scatter magic numbers in ranking services.
 */
export const RANKING_CONFIG = {
  // Bump whenever feed selection behavior changes so short-lived cached pages
  // from a previous algorithm cannot keep serving an obsolete empty result.
  feedAlgorithmVersion: 4,

  // For You Feed Weights (sum should be normalized around 1.0)
  weights: {
    watch: 0.28,        // Watch time ratio (0.0 - 1.0)
    completion: 0.18,   // Video completion rate (0.0 - 1.0)
    engagement: 0.14,   // Bayesian smoothed interaction rate
    share: 0.09,        // Explicit virality signal
    bookmark: 0.05,     // High intent saving signal
    follow: 0.08,       // Explicit binary follow signal (0 or 1)
    relationship: 0.07, // Affinity between viewer and creator
    freshness: 0.05,    // Exponential half-life decay score
    interest: 0.06,     // Matching hashtags / viewer interests
  },

  // Following Feed Weights (prioritizes recency and relationship)
  followingWeights: {
    recency: 0.40,
    watch: 0.30,
    engagement: 0.20,
    relationship: 0.10,
  },

  // Hashtag Feed Weights
  hashtagWeights: {
    watch: 0.30,
    completion: 0.20,
    engagement: 0.15,
    share: 0.10,
    freshness: 0.15,
    relevance: 0.10,
  },

  // Recommendation Weights
  recommendationWeights: {
    creatorAffinity: 0.35,
    interestOverlap: 0.30,
    qualityPrior: 0.20,
    freshness: 0.15,
  },

  // Freshness half-life in hours (exponential decay: exp(-hours / freshnessTauHours))
  freshnessTauHours: 36,

  // Reference maximum views for logarithmic normalization
  referenceViews: 1000000,

  // Bayesian Smoothing Priors
  smoothing: {
    priorEngagement: 0.02, // 2% assumed prior engagement
    priorObservations: 50, // 50 view equivalent weight
  },

  // Controlled Exploration vs Exploitation
  exploration: {
    rate: 0.10,         // 10% of ranked feed reserved for discovery / cold-start
    coldStartThreshold: 100, // Posts with < 100 views are eligible for cold-start exploration
    coldStartBoost: 0.30,    // Base quality score assigned to new posts
  },

  // Diversity & Saturation Limits
  diversity: {
    maxConsecutivePerCreator: 2,  // Max 2 consecutive items from same creator
    maxCreatorShareInWindow: 0.25, // Max 25% of any 20-item window from same creator
    maxConsecutiveMediaType: 4,   // Ensure mix of video/image/text
    maxConsecutivePerHashtag: 3,  // Max 3 consecutive items with same primary hashtag
    maxHashtagShareInWindow: 0.35, // Max 35% of any 20-item window sharing a dominant hashtag
  },

  // Feed-session and duplicate-suppression bounds.
  // Keep these small and explicit so feed personalization never requires
  // unbounded per-user state in MongoDB request paths.
  feedSession: {
    minTtlSeconds: 180,
    maxIds: 1000,
    scanBatch: 48,
    recentWatchSuppressionLimit: 100,
    recentCreatorAffinityLimit: 20,
  },

  // Negative Feedback Penalties
  penalties: {
    notInterested: 0.40, // 40% score reduction for not interested signals
    quickSkip: 0.15,     // 15% reduction for rapid skips
    maxNegativeDampening: 0.85, // Cap total negative penalty at 85%
  },

  // Bounded Candidate Generation Pool Sizes
  candidateLimits: {
    forYou: 150,
    following: 150,
    hashtag: 100,
    recommendations: 50,
  },

  // Cache TTLs in seconds
  cacheTtl: {
    forYou: 60,
    following: 60,
    hashtag: 120,
    recommendations: 300,
    trendingHashtags: 300,
  },
} as const;
