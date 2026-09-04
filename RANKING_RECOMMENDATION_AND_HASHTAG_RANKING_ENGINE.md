# Kruviq — Ranking, Recommendation & Hashtag Ranking Engine

You are implementing the **core ranking and recommendation system for Kruviq**.

This is a critical architectural change.

## Core Rule

**NO HOME, FOR YOU, FOLLOWING, REELS, HASHTAG, OR RECOMMENDATION ENDPOINT MAY RETURN RAW DATABASE CONTENT DIRECTLY.**

The database is a **candidate source**, not the final ordering mechanism.

Never do this:

```text
SELECT posts
ORDER BY createdAt DESC
LIMIT 20
```

and return those posts directly to the client.

Instead:

```text
DATABASE
   ↓
CANDIDATE GENERATION
   ↓
ELIGIBILITY FILTERING
   ↓
FEATURE CALCULATION
   ↓
RANKING SCORE
   ↓
DIVERSITY / SAFETY RULES
   ↓
FINAL RANKED RESULTS
   ↓
API
```

The ranking engine must be the mandatory path between content storage and content delivery.

---

# 1. Ranking Architecture

Create a dedicated ranking subsystem.

Conceptually:

```text
RankingEngine
│
├── CandidateService
│
├── EligibilityService
│
├── FeatureService
│
├── ScoringService
│
├── DiversityService
│
├── FreshnessService
│
├── RecommendationService
│
├── HashtagRankingService
│
└── RankingTelemetryService
```

Do not put ranking formulas directly inside controllers.

Controllers should call:

```text
HomeRankingService
ForYouRankingService
FollowingRankingService
HashtagRankingService
RecommendationService
```

which internally use the ranking engine.

---

# 2. Mandatory Ranking Pipeline

Every content-discovery request must follow:

```text
Request
  ↓
Identify viewer
  ↓
Generate candidates
  ↓
Remove ineligible content
  ↓
Calculate ranking features
  ↓
Calculate score
  ↓
Apply freshness
  ↓
Apply relationship signals
  ↓
Apply engagement signals
  ↓
Apply watch-quality signals
  ↓
Apply diversity rules
  ↓
Remove duplicates
  ↓
Final ranking
  ↓
Cursor pagination
  ↓
Return results
```

The client must NEVER receive an unordered database result set.

---

# 3. Candidate Generation

Do not attempt to rank the entire database.

Generate a bounded candidate pool first.

Candidate sources can include:

```text
recent eligible videos
followed creators
popular content
content matching user interests
content matching hashtags
content similar to watched content
content from creators with strong viewer relationships
new content requiring exploration
```

The candidate pool should be reasonably bounded.

For example:

```text
Home request
    ↓
500 candidates
    ↓
filter
    ↓
score
    ↓
top 50
    ↓
diversity
    ↓
return 20
```

Use values appropriate to actual Kruviq traffic and database capacity.

Do not blindly fetch thousands or millions of rows.

---

# 4. Eligibility Filtering

Before scoring, remove content the viewer should not see.

Exclude:

```text
deleted posts
unpublished posts
failed media
moderation-rejected posts
blocked creators
users blocked by viewer
users who blocked viewer
private content without permission
expired content
content unavailable in viewer's region if applicable
already consumed content when appropriate
```

Centralize this logic.

Do not duplicate these rules in every endpoint.

---

# 5. Ranking Signals

Build the ranking system around measurable signals.

Primary signals:

```text
watch time
completion rate
rewatches
likes
comments
shares
saves
follows
views
creator/viewer relationship
mutual relationships
freshness
negative feedback
skips
```

Do NOT rank purely on:

```text
views
likes
createdAt
```

A post with millions of views should not automatically dominate every user's For You feed.

---

# 6. Watch Time Must Be a Major Signal

Watch behavior is one of the strongest signals.

Calculate:

```text
averageWatchRatio =
    totalWatchTime / (videoDuration × validViews)
```

Clamp the value between:

```text
0 and 1
```

Also calculate completion:

```text
completionRate =
    completedViews / validViews
```

Use both rather than relying only on raw watch time.

For example:

```text
watchScore =
    0.60 × averageWatchRatio
  + 0.40 × completionRate
```

Normalize/clamp the result.

Do not allow a single unusually long watch event to dominate the ranking.

---

# 7. Engagement Score

Calculate engagement quality rather than raw engagement.

For example:

```text
engagementRate =
(
    likes
  + 2 × comments
  + 3 × shares
  + 2 × saves
)
/
max(views, 1)
```

Use logarithmic normalization where appropriate to prevent huge accounts from dominating purely through volume.

For example:

```text
normalizedLikes =
    log(1 + likes)
```

rather than using raw likes directly.

The exact coefficients should be configurable.

Do NOT scatter magic numbers throughout the codebase.

Create a central ranking configuration.

---

# 8. Follow Signal

Following a creator is a strong relationship signal.

Example:

```text
followScore =
    creatorIsFollowed ? 1 : 0
```

For Following feeds, this becomes a major eligibility requirement.

For For You, following should be a positive signal but should NOT cause the feed to become entirely following-based.

---

# 9. Mutual Relationship Signal

Use relationship strength where data exists.

Potential signals:

```text
mutual follows
mutual interactions
profile visits
previous engagement
creator follows viewer
viewer frequently watches creator
viewer frequently completes creator's videos
```

Create a normalized:

```text
relationshipScore ∈ [0,1]
```

Do not make mutual relationships an absolute requirement.

They are a ranking signal, not a hard filter.

---

# 10. View Signal

Views matter, but views must not dominate.

Use logarithmic normalization:

```text
viewScore =
    log(1 + views) / log(1 + referenceViews)
```

Clamp the result to:

```text
[0,1]
```

This prevents a video with 10 million views from automatically defeating a highly relevant video with 10,000 views.

---

# 11. Freshness

New content needs an opportunity to be discovered.

Create a decay function.

For example:

```text
freshnessScore =
    exp(-ageHours / τ)
```

where `τ` is configurable.

Do NOT simply sort by:

```text
createdAt DESC
```

Freshness should be one component of ranking.

A strong older post can still outrank a weak new post.

---

# 12. Quality Score

Create a normalized quality score based on available behavioral data.

Example:

```text
qualityScore =
    0.40 × watchScore
  + 0.20 × completionScore
  + 0.15 × engagementScore
  + 0.10 × shareScore
  + 0.10 × saveScore
  + 0.05 × relationshipScore
```

Do not blindly copy these weights if the existing data demonstrates better values.

Make the weights configurable.

---

# 13. Final For You Score

Create a clean mathematical scoring model.

A recommended initial structure:

```text
baseScore =
      W_watch        × watchScore
    + W_completion   × completionScore
    + W_engagement   × engagementScore
    + W_share        × shareScore
    + W_save         × saveScore
    + W_follow       × followScore
    + W_relationship × relationshipScore
    + W_views        × viewScore
    + W_freshness    × freshnessScore
    + W_interest     × interestScore
```

Then apply penalties:

```text
finalScore =
    baseScore
    × qualityMultiplier
    × freshnessMultiplier
    × explorationMultiplier
    × diversityMultiplier
    × negativeFeedbackMultiplier
```

Keep all values normalized.

The final score should be deterministic for the same input feature snapshot.

---

# 14. Negative Signals

The system must learn from negative behavior.

Signals can include:

```text
rapid skip
very short watch
"Not interested"
hide
report
unfollow after exposure
repeated immediate swipes
```

Create:

```text
negativeFeedbackScore ∈ [0,1]
```

and apply a penalty.

For example:

```text
finalScore =
    finalScore × (1 - negativeFeedbackScore)
```

Do not allow negative signals to permanently destroy content unless the user explicitly blocks/reports it.

---

# 15. Exploration vs Exploitation

Do not make For You exclusively show content that already performs well.

Introduce controlled exploration.

For example:

```text
90% exploitation
10% exploration
```

The exact ratio should be configurable.

Exploration can introduce:

```text
new creators
new hashtags
new topics
new content
low-view content with promising early watch metrics
```

This is essential for allowing new creators to enter the recommendation ecosystem.

Do not allow random content to overwhelm the feed.

---

# 16. New Content Cold Start

New posts have:

```text
views = 0
likes = 0
watchTime = 0
```

Do not give them a score of zero and permanently bury them.

Introduce a controlled initial exploration score.

Conceptually:

```text
coldStartBoost =
    explorationWeight × creatorQualityPrior
```

Then update the score rapidly as real engagement data arrives.

Do NOT artificially inflate new content indefinitely.

---

# 17. Bayesian / Smoothed Engagement

Avoid ranking small-sample content purely on raw ratios.

Example:

```text
1 like / 2 views = 50%
```

should not automatically beat:

```text
10,000 likes / 100,000 views = 10%
```

Use smoothing.

Conceptually:

```text
smoothedRate =
    (successes + priorSuccesses)
    /
    (observations + priorObservations)
```

Choose reasonable priors.

The objective is to avoid tiny sample sizes creating extreme rankings.

---

# 18. Creator Saturation

Do not show the same creator repeatedly.

Example rule:

```text
maximum 1-2 consecutive items from the same creator
```

and:

```text
maximum creator share within a feed window
```

Use a diversity penalty rather than completely excluding high-quality creators.

---

# 19. Content Diversity

Do not return:

```text
20 videos
20 different videos
same creator
same hashtag
same topic
```

Apply diversity across:

```text
creator
hashtag
topic
content type
sound
```

Where appropriate.

The feed should feel varied while still being personalized.

---

# 20. Home / For You Ranking

Home For You must use the ranking engine.

Never:

```text
SELECT * FROM posts
ORDER BY createdAt DESC
```

for the final response.

Instead:

```text
candidatePosts
    ↓
feature extraction
    ↓
ranking
    ↓
diversity
    ↓
top results
```

Home should be personalized per user.

Anonymous users can use a global/popularity/freshness ranking until personalization signals exist.

---

# 21. Following Ranking

Following should be much more relationship-focused.

Candidate source:

```text
creators followed by viewer
```

Then rank using:

```text
watch quality
engagement
relationship
freshness
creator relevance
```

Do not simply return:

```text
following creators → newest posts
```

The Following tab is still ranked.

---

# 22. Hashtag Ranking

Build a dedicated hashtag ranking system.

Hashtags should not simply return:

```text
SELECT posts WHERE hashtag = X
ORDER BY createdAt DESC
```

Instead:

```text
Hashtag
   ↓
Candidate posts
   ↓
Eligibility
   ↓
Hashtag relevance
   ↓
Watch quality
   ↓
Engagement
   ↓
Freshness
   ↓
Creator quality
   ↓
Diversity
   ↓
Ranked results
```

---

# 23. Hashtag Relevance

Calculate:

```text
hashtagRelevance ∈ [0,1]
```

based on:

```text
exact hashtag match
content-topic similarity
caption relevance
historical performance under hashtag
viewer interest
```

Exact hashtag matching should be a requirement for hashtag-specific discovery unless the product intentionally supports related-topic expansion.

---

# 24. Hashtag Score

Create a hashtag-specific score.

Example:

```text
hashtagScore =
      0.30 × watchScore
    + 0.20 × completionScore
    + 0.15 × engagementScore
    + 0.10 × shareScore
    + 0.10 × saveScore
    + 0.10 × freshnessScore
    + 0.05 × hashtagRelevance
```

Adjust weights based on real data.

Do not rank hashtag content purely by views.

---

# 25. Trending Hashtags

If Kruviq has a Trending/Explore hashtag surface, calculate trend velocity.

Conceptually:

```text
trendVelocity =
    recentUsageRate / historicalUsageRate
```

Combine with:

```text
recentViews
recentEngagement
uniqueCreators
growthRate
```

A hashtag should trend because its activity is accelerating, not merely because it has accumulated a large lifetime count.

---

# 26. Recommendation Engine

Recommendations must also pass through ranking.

Do not return:

```text
random users
random posts
latest users
```

without scoring.

For recommended creators:

```text
creatorRecommendationScore =
      relationshipScore
    + interestSimilarity
    + engagementQuality
    + creatorQuality
    + freshness
    + mutualConnections
```

For recommended content:

```text
contentRecommendationScore =
      watchSimilarity
    + topicSimilarity
    + creatorAffinity
    + engagementQuality
    + freshness
    + exploration
```

Normalize all values.

---

# 27. Personalization

Create a user preference/profile representation from available behavior.

Potential signals:

```text
watched hashtags
watched creators
completed videos
liked content
saved content
shared content
followed creators
skipped content
```

Do not build a giant ML model initially.

Create a lightweight preference vector/profile.

Conceptually:

```text
User Interest Profile
 ├── topics
 ├── hashtags
 ├── creators
 ├── sounds
 └── content preferences
```

Use this profile during candidate scoring.

---

# 28. Watch-Time Weighting

Watch time must distinguish:

```text
video length
actual watch duration
completion
rewatch
```

Do not reward long videos simply because they have more absolute watch seconds.

Use normalized metrics such as:

```text
watchRatio =
    watchSeconds / videoDuration
```

and:

```text
completionRate
```

where appropriate.

---

# 29. Rewatch Signal

A rewatch is a strong positive signal.

If the same viewer watches the same content multiple times:

```text
rewatchScore > normalWatchScore
```

but cap the contribution.

Do not allow automated loops or abnormal behavior to artificially inflate ranking.

---

# 30. Fraud / Manipulation Protection

Ranking must be resistant to obvious manipulation.

Identify suspicious patterns such as:

```text
extremely rapid repeated views
same user repeatedly generating views
abnormal engagement spikes
bot-like watch patterns
repeated likes/unlikes
automated follow/unfollow
```

Do not let suspicious activity contribute normally to ranking.

If the project already has anti-abuse infrastructure, integrate with it.

---

# 31. Ranking Cache

Use caching only for expensive ranking computations.

Do NOT cache every database query.

Potential cache targets:

```text
For You candidate sets
Following candidate sets
expensive recommendation calculations
hashtag ranking results
trending hashtag calculations
```

Use feature-specific keys.

Do not make Redis/Valkey mandatory for every API request.

If ranking can efficiently execute without cache for a small request, do not add unnecessary cache traffic.

---

# 32. Ranking Snapshots

Where appropriate, compute ranking features asynchronously.

For example:

```text
engagement counters
watch statistics
creator quality
hashtag velocity
user preference vectors
```

Do not recalculate expensive aggregates from raw event tables on every Home request.

Prefer:

```text
events
 ↓
aggregation worker
 ↓
ranking features
 ↓
ranking engine
```

This is important for scalability.

---

# 33. No Raw Database Ordering

Search the entire codebase for:

```text
orderBy(createdAt)
ORDER BY created_at
ORDER BY views
ORDER BY likes
findMany()
find()
```

inside discovery/feed/recommendation endpoints.

Determine whether each result is being returned without ranking.

Replace discovery paths with the ranking engine.

Raw database ordering is allowed only for:

```text
internal administrative operations
specific deterministic lookups
non-discovery operations
```

It must NOT be the final ordering mechanism for:

```text
Home
For You
Following
Reels
Recommendations
Hashtag discovery
Trending
Explore
```

---

# 34. Ranking Configuration

Create one centralized ranking configuration.

Example:

```text
RANKING_CONFIG

watchWeight
completionWeight
likeWeight
commentWeight
shareWeight
saveWeight
followWeight
relationshipWeight
viewWeight
freshnessWeight
interestWeight

creatorDiversityLimit
hashtagDiversityLimit
explorationRate

freshnessDecay
coldStartBoost
negativeFeedbackPenalty
```

Do not hardcode weights throughout controllers/services.

Allow the values to be tuned later without rewriting the ranking engine.

---

# 35. Mathematical Requirements

The ranking system must:

* normalize features to comparable ranges
* prevent one metric from dominating
* use logarithmic normalization for large counters
* use smoothing for small samples
* apply freshness decay
* include negative signals
* include exploration
* include diversity
* avoid creator monopolization
* handle zero-data/new content
* be deterministic for the same feature snapshot
* be computationally efficient

Avoid expensive ML inference on every request unless infrastructure already supports it.

The first version should be a **high-performance deterministic ranking algorithm** that can later be replaced or enhanced by ML.

---

# 36. Performance Requirements

The ranking system must not perform:

```text
N database queries per candidate
```

Avoid:

```text
for post in posts:
    query creator
    query likes
    query views
    query watch time
```

This creates N+1 problems.

Instead, use:

```text
bulk queries
joins
aggregated feature tables
precomputed counters
batched reads
```

Calculate features efficiently.

The ranking engine should operate on a bounded candidate set.

---

# 37. Pagination

Use cursor-based pagination.

Do not use large offsets.

Ranking cursors should encode enough information to maintain stable pagination.

Avoid returning duplicate content across pages.

If ranking changes between requests, use a ranking snapshot/version where necessary.

---

# 38. Observability

Track:

```text
ranking latency
candidate count
filtered candidate count
final result count
cache hit rate
ranking score distribution
watch score
completion score
engagement score
freshness score
diversity score
```

Also track recommendation outcomes:

```text
impression
watch
completion
skip
like
comment
share
save
follow
```

This data will eventually allow the ranking weights to be optimized from actual user behavior.

---

# 39. Explainability / Debug Mode

Create an internal-only ranking debug capability.

For authorized development/admin use, allow inspection such as:

```text
postId
watchScore
completionScore
engagementScore
relationshipScore
viewScore
freshnessScore
interestScore
negativeFeedbackScore
finalScore
```

Do NOT expose internal ranking scores to ordinary users.

This will make ranking bugs significantly easier to diagnose.

---

# 40. Tests

Create comprehensive tests.

Test:

```text
high watch time > low watch time
high completion > low completion
strong relationship > weak relationship
quality engagement > raw view count
fresh content gets exploration
new content receives cold-start opportunity
negative feedback lowers score
same creator does not dominate
same hashtag does not dominate
blocked content never appears
deleted content never appears
private content is filtered
following ranking only includes eligible followed creators
For You is personalized
hashtag ranking is not chronological
```

Also test edge cases:

```text
0 views
0 likes
0 watch time
new user
new creator
new post
very long video
very short video
viral video
low-view high-quality video
```

---

# 41. Acceptance Criteria

The implementation is complete only when:

* [ ] Home never returns raw database ordering.
* [ ] For You never returns raw database ordering.
* [ ] Following never returns raw database ordering.
* [ ] Reels never returns raw database ordering.
* [ ] Recommendations are ranked.
* [ ] Hashtag results are ranked.
* [ ] Trending hashtags use velocity/growth rather than lifetime count alone.
* [ ] Watch time is a major ranking signal.
* [ ] Completion rate is used.
* [ ] Likes are used.
* [ ] Comments are used.
* [ ] Shares are used.
* [ ] Saves are used.
* [ ] Follows are used.
* [ ] Views are used but cannot dominate.
* [ ] Mutual/relationship signals are used.
* [ ] Freshness is included.
* [ ] Negative feedback is included.
* [ ] New content receives controlled exploration.
* [ ] Ranking uses normalized mathematical scores.
* [ ] Large counters use appropriate logarithmic normalization.
* [ ] Small samples use smoothing.
* [ ] Creator/content diversity is enforced.
* [ ] Candidate generation is bounded.
* [ ] N+1 queries are eliminated.
* [ ] Ranking features are efficiently aggregated.
* [ ] Redis/cache is used selectively for expensive ranking operations.
* [ ] Ranking weights are centralized and configurable.
* [ ] Ranking is deterministic for identical feature snapshots.
* [ ] Cursor pagination works.
* [ ] Ranking metrics are observable.
* [ ] Existing tests pass.
* [ ] New ranking tests pass.
* [ ] Type checking passes.
* [ ] Lint passes.
* [ ] Production build passes.

# Final Principle

Kruviq must operate on this fundamental rule:

```text
DATABASE = SOURCE OF CANDIDATES

RANKING ENGINE = DECIDES WHAT THE USER SEES
```

Never:

```text
DATABASE → CLIENT
```

Always:

```text
DATABASE
   ↓
CANDIDATES
   ↓
FILTER
   ↓
FEATURES
   ↓
MATHEMATICAL RANKING
   ↓
DIVERSITY
   ↓
PERSONALIZATION
   ↓
FINAL RESULTS
   ↓
CLIENT
```

The objective is not to copy TikTok's proprietary algorithm.

Build a **Kruviq-owned, clean, deterministic, performant recommendation system inspired by the publicly understood principles of modern short-form video ranking**, using Kruviq's actual behavioral data and infrastructure.

Do not fabricate metrics that do not exist. If a required signal is missing, identify it, add the minimum necessary instrumentation/data model, and integrate it into the ranking pipeline properly.
