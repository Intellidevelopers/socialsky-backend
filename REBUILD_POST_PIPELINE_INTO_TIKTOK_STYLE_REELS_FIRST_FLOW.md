# Kruviq — Rebuild Post Pipeline Into TikTok-Style Reels-First Flow

You are modifying the Kruviq backend and frontend post/publishing architecture.

The goal is to completely remove the current **Instagram-style feed posting model** and replace it with a **TikTok-style single-content/reels publishing model**.

Do not make superficial UI changes. Audit the entire existing post creation, media upload, feed, home, reels, ranking, recommendation, sound, and publishing pipeline and refactor the architecture so the new behavior is consistent end-to-end.

---

# 1. New Core Product Rule

Kruviq has **ONE primary content feed: Home**.

There should no longer be a separate concept where users publish:

```text
Instagram-style Feed Post
```

versus:

```text
Reel
```

Everything published by a user becomes Home content.

The Home experience is the unified ranked content stream.

Conceptually:

```text
CREATE CONTENT
      ↓
PUBLISH
      ↓
HOME CONTENT
      ↓
RANKING ENGINE
      ↓
┌──────────────────────────────┐
│ Following / For You ranking  │
└──────────────────────────────┘
      ↓
HOME
```

Every published post must therefore be eligible for Home.

---

# 2. Remove the Instagram-Style Posting Model

Audit the entire codebase for concepts such as:

```text
feedPost
feed posts
FeedPost
isFeed
postType = "feed"
feed-only publishing
feed-specific controllers
feed-specific publishing services
separate feed creation endpoints
separate Instagram-style feed pipeline
```

Remove or refactor these concepts where they conflict with the new architecture.

Do NOT maintain two independent publishing pipelines.

There should be one canonical publishing pipeline.

---

# 3. Everything Published Is Home Content

The following content types must all default to Home:

```text
Text Post
Image Post
Video Post
```

All of them should be represented as Home content.

The canonical behavior should be equivalent to:

```text
isReel = true
```

for newly published content.

If the current database schema uses `isReel`, preserve compatibility where practical, but ensure new publishing behavior defaults to:

```text
isReel: true
```

for:

* text posts
* image posts
* video posts

Do not allow the normal publishing flow to create a non-Reel/Feed-style post.

If legacy records contain:

```text
isReel = false
```

handle them safely and migrate/backfill them where appropriate.

Do not silently break existing production data.

---

# 4. TikTok-Style Publishing Flow

The publishing flow should behave conceptually like:

```text
User taps Create
      ↓
Selects/records content
      ↓
Text / Image / Video
      ↓
Editing / Caption / Metadata
      ↓
Select Sound
      ↓
Choose sound
      ↓
Preview
      ↓
Publish
      ↓
Post becomes Home content
      ↓
Ranking system evaluates it
      ↓
Content appears in Home
```

For video publishing, prioritize the TikTok/Reels-style experience.

There should NOT be a separate:

```text
Post to Feed
```

decision.

Publishing means:

```text
Publish to Home
```

automatically.

---

# 5. Content Types

Support these canonical content types:

```text
TEXT
IMAGE
VIDEO
```

All three should enter the same Home content system.

Example conceptual model:

```text
Post
 ├── id
 ├── userId
 ├── type: TEXT | IMAGE | VIDEO
 ├── isReel: true
 ├── caption
 ├── media
 ├── soundId
 ├── status
 ├── createdAt
 └── ranking metadata
```

Use the existing schema conventions if they differ, but preserve the same conceptual behavior.

Do not create unnecessary duplicate Post/Reel entities unless the current architecture absolutely requires them.

---

# 6. Video Posting

Video should follow the most complete TikTok-style pipeline.

Flow:

```text
Select/record video
      ↓
Upload
      ↓
Process/transcode
      ↓
Generate thumbnail
      ↓
Extract duration
      ↓
Select sound
      ↓
Add caption
      ↓
Publish
      ↓
Create canonical Post
      ↓
isReel = true
      ↓
Add to Home ranking pool
```

The video should NOT first enter an Instagram-style feed and then separately be copied into Reels.

There should be ONE canonical content record.

---

# 7. Text Posts

Text posts should also become Home content.

Example:

```text
POST TEXT
   ↓
Post
   ↓
isReel = true
   ↓
Home ranking
```

Do not create a separate text-feed subsystem.

Text content should be eligible for Home ranking alongside image/video content.

---

# 8. Image Posts

Image posts follow the same canonical pipeline:

```text
IMAGE
   ↓
Upload/process
   ↓
Create Post
   ↓
isReel = true
   ↓
Home ranking
```

Do not send image posts to an independent Instagram-style feed.

---

# 9. Home Is the Single Content Destination

Refactor Home so that it is the primary content discovery surface.

Home should not simply mean:

```text
latest posts
```

It should consume ranked content.

Conceptually:

```text
Home
 └── Ranking Service
       ├── Following content
       ├── For You candidates
       ├── New content
       ├── Engagement signals
       ├── User interests
       └── Ranking score
```

The final Home result should be ranked.

---

# 10. Create a Dedicated Ranking API

Create a dedicated ranking endpoint/service for retrieving video content.

The system must support:

### Following

Return videos/content from accounts the user follows.

Conceptually:

```text
GET /api/videos/ranking/following
```

or use the existing API naming convention.

The endpoint should:

* authenticate the user
* identify followed accounts
* retrieve eligible published content
* filter out unavailable/deleted/private content
* rank the results
* paginate results
* return the appropriate content metadata

---

# 11. For You Ranking

Create a dedicated endpoint/service for For You videos.

Conceptually:

```text
GET /api/videos/ranking/for-you
```

The endpoint should:

* authenticate the user
* generate candidates
* rank candidates
* personalize results
* exclude blocked users/content
* exclude already-consumed content where appropriate
* paginate results
* return ranked content

The exact ranking algorithm should be based on the existing Kruviq architecture.

Do not invent a complex ML recommendation system if one does not already exist.

Start with a clean deterministic ranking architecture that can later evolve.

---

# 12. Ranking Architecture

Create a dedicated ranking layer.

Conceptually:

```text
VideoRankingService
       │
       ├── getFollowingVideos()
       │
       └── getForYouVideos()
```

Possible internal architecture:

```text
Candidate Generation
        ↓
Filtering
        ↓
Scoring
        ↓
Ranking
        ↓
Pagination
        ↓
Response
```

Do not put ranking logic directly inside controllers.

Controllers should call the ranking service.

---

# 13. Following Ranking

Following ranking should prioritize content from accounts the user follows.

Potential ranking signals:

```text
recency
engagement
relationship strength
watch behavior
content quality
```

Keep the initial implementation practical.

Do not introduce unnecessary complexity.

---

# 14. For You Ranking

For You should rank content based on available signals.

Review the existing database and analytics infrastructure for signals such as:

```text
watch time
completion rate
likes
comments
shares
saves
follows
profile visits
replays
skips
content age
creator engagement
user interests
```

Use only signals that actually exist in the codebase.

If some signals do not exist, do not fabricate them.

Design the ranking service so additional signals can be added later.

---

# 15. Content Eligibility

Only eligible content should enter ranking.

Create a clear eligibility layer.

Content should generally be excluded if:

```text
deleted
blocked
private when viewer cannot access
moderation rejected
processing failed
unpublished
user blocked creator
creator blocked viewer
expired
```

Use the actual application rules already present in the codebase.

Do not duplicate filtering logic across multiple endpoints.

---

# 16. Home Integration

Home should consume the ranking system rather than independently querying posts.

Conceptually:

```text
GET /home
      ↓
HomeService
      ↓
VideoRankingService
      ↓
For You / Following strategy
      ↓
Ranked content
```

If Home currently has multiple independent feeds such as:

```text
feed
reels
explore
home
```

audit them carefully.

The target architecture is:

```text
HOME
  ↓
ONE CONTENT PIPELINE
  ↓
RANKING
```

The UI may still have tabs such as:

```text
For You
Following
```

but these should be different ranking strategies over the same canonical content pool.

---

# 17. Sound Selection Before Publishing

Add a sound-selection step to the publishing flow.

Before publishing a post, the user should be able to:

```text
Choose Sound
```

The flow should be:

```text
Create content
      ↓
Edit
      ↓
Choose Sound
      ↓
Preview
      ↓
Publish
```

The user should be able to search/browse available sounds and select one.

---

# 18. Sound Data Model

Audit the existing sound/audio implementation.

If a sound system already exists, reuse it.

Otherwise introduce a canonical sound relationship.

Conceptually:

```text
Sound
 ├── id
 ├── title
 ├── artist
 ├── audioUrl
 ├── coverUrl
 ├── duration
 ├── usageCount
 └── metadata
```

Post:

```text
Post
 └── soundId
```

Do not duplicate the audio file into every post.

A post should reference the selected sound.

---

# 19. Sound Usage

When a user publishes with a sound:

```text
post.soundId = selectedSound.id
```

Increment or asynchronously update sound usage statistics where appropriate.

Do not make sound usage updates generate excessive Redis commands or synchronous database work.

Use the existing background-job architecture if available.

---

# 20. Original Audio vs Selected Sound

Preserve the distinction between:

```text
original video audio
```

and:

```text
selected platform sound
```

If the application supports both, represent them separately.

Do not overwrite the original media metadata simply because the user selected a sound.

The playback layer should be able to determine:

```text
video media
+
selected sound
```

and handle them correctly.

---

# 21. Drafts

If drafts already exist, update the draft model to support:

```text
content
media
caption
soundId
publishing metadata
```

The user should be able to select a sound before publishing and retain that selection in the draft.

Do not require the user to restart the creation process when returning to a draft.

---

# 22. Publishing State Machine

Audit the existing publishing state machine.

Prefer a clean lifecycle such as:

```text
DRAFT
   ↓
UPLOADING
   ↓
PROCESSING
   ↓
READY
   ↓
PUBLISHED
```

For video:

```text
UPLOAD
 ↓
TRANSCODE
 ↓
THUMBNAIL
 ↓
MEDIA READY
 ↓
PUBLISH
```

Only published content should enter Home ranking.

Do not expose processing/incomplete content to Home.

---

# 23. Remove Duplicate Pipelines

Search for code paths where the same video/content is:

```text
created as Post
      ↓
copied to Feed
      ↓
copied to Reels
      ↓
copied to Home
```

Replace this with:

```text
ONE POST
   ↓
HOME CONTENT
   ↓
RANKING
```

Avoid duplicated records unless technically required.

---

# 24. API Cleanup

Audit existing endpoints.

Identify endpoints such as:

```text
createFeedPost
createReel
createPost
publishToFeed
publishReel
```

Determine which should be removed, deprecated, or redirected.

The target should be a canonical publishing endpoint.

Conceptually:

```text
POST /api/posts
```

or the equivalent convention already used by Kruviq.

The endpoint should create canonical Home content.

Do not break clients unnecessarily.

If an old endpoint is still consumed by existing clients, preserve backward compatibility temporarily and route it through the new canonical publishing service.

Do not maintain two independent implementations.

---

# 25. Database Migration

Audit the database schema for fields/enums such as:

```text
postType
isReel
feedType
contentType
destination
placement
```

Determine which fields are still required.

Do not immediately delete columns that production code still depends on.

Where appropriate:

```text
legacy feed concept
        ↓
migration
        ↓
canonical Home/Reel content
```

Ensure:

```text
new posts → isReel = true
```

by default.

Add database defaults where appropriate so backend code cannot accidentally create old-style posts.

---

# 26. Pagination

Ranking endpoints must support efficient pagination.

Prefer cursor-based pagination for infinite-scroll video feeds.

Avoid:

```text
OFFSET 100000
```

for large content sets.

Use a stable cursor based on the ranking implementation.

The cursor must remain safe and deterministic.

Example conceptual response:

```json
{
  "items": [],
  "nextCursor": "...",
  "hasMore": true
}
```

Use the existing API response convention if one already exists.

---

# 27. Performance

The new architecture must avoid:

```text
Home request
 → query every post
 → calculate ranking in controller
 → query Redis repeatedly
 → query database repeatedly
 → sort entire dataset
```

Instead:

```text
Home request
 ↓
Ranking service
 ↓
Candidate generation
 ↓
Efficient filtering
 ↓
Scoring
 ↓
Top N
 ↓
Response
```

Reuse the caching optimization rules from the previous backend audit.

Caching should be applied specifically to expensive ranking/recommendation computations.

Do NOT add Redis calls to every Home request simply because a cache exists.

---

# 28. Caching for Ranking

Use caching selectively for:

```text
Home ranking
Reels ranking
For You ranking
Recommendation computation
```

Do not globally cache:

```text
every Post GET
every user GET
every endpoint
```

Cache expensive reusable ranking results where appropriate.

Use feature-specific cache keys.

Example:

```text
ranking:for-you:{userId}:{cursor}
ranking:following:{userId}:{cursor}
```

Use appropriate TTLs and invalidation.

Avoid generating new ranking results on every request when a valid ranked result can be reused.

---

# 29. Events / Analytics

Review the existing engagement tracking pipeline.

Ensure events such as:

```text
video impression
video play
watch duration
completion
like
comment
share
save
follow
skip
```

can eventually feed the ranking system.

Do not block video playback or publishing on expensive ranking analytics.

Prefer asynchronous processing where the architecture supports it.

---

# 30. Security

Ensure users cannot:

* publish content as another user
* attach unauthorized sounds
* access private content through ranking
* see blocked users' content
* bypass moderation
* publish media belonging to another account
* manipulate ranking parameters through API input

Validate:

```text
userId
post ownership
soundId
media ownership
visibility
moderation state
```

on the backend.

Never trust the client to set:

```text
isReel
userId
rankingScore
published
moderationStatus
```

The backend must control these values.

---

# 31. Tests

Add/update tests for:

### Publishing

```text
text post → Home/isReel
image post → Home/isReel
video post → Home/isReel
```

### Sound

```text
publish with sound
publish without sound
invalid sound
unauthorized sound
draft with sound
```

### Ranking

```text
following ranking
For You ranking
pagination
blocked content filtering
private content filtering
deleted content filtering
unpublished content filtering
```

### Home

```text
Home returns ranked content
Home does not use legacy feed pipeline
Home supports For You
Home supports Following
```

### Regression

Run:

```text
unit tests
integration tests
type checking
lint
build
database migration validation
```

Fix all regressions caused by the refactor.

---

# 32. Final Architecture

The desired architecture should conceptually become:

```text
                         ┌──────────────┐
                         │    CREATE    │
                         └──────┬───────┘
                                ↓
                  ┌─────────────────────────┐
                  │ Text / Image / Video    │
                  └────────────┬────────────┘
                               ↓
                     ┌─────────────────┐
                     │ Edit / Caption  │
                     └────────┬────────┘
                              ↓
                     ┌─────────────────┐
                     │  Select Sound   │
                     └────────┬────────┘
                              ↓
                     ┌─────────────────┐
                     │     Publish     │
                     └────────┬────────┘
                              ↓
                     ┌─────────────────┐
                     │ Canonical Post  │
                     │  isReel = true  │
                     └────────┬────────┘
                              ↓
                     ┌─────────────────┐
                     │  Home Content   │
                     └────────┬────────┘
                              ↓
                    ┌────────────────────┐
                    │ Ranking Engine     │
                    ├────────────────────┤
                    │ For You            │
                    │ Following          │
                    └─────────┬──────────┘
                              ↓
                         ┌─────────┐
                         │  HOME   │
                         └─────────┘
```

There should be **no separate Instagram-style Feed publishing destination**.

---

# 33. Important Implementation Rule

Do not simply rename existing "feed" variables to "reel".

Perform a real architectural audit.

Find every place where the old feed/reel distinction affects:

* database
* APIs
* controllers
* services
* repositories
* upload pipeline
* media processing
* ranking
* recommendations
* caching
* notifications
* analytics
* search
* home
* frontend publishing flow
* frontend navigation
* tests

Then refactor the system around the new canonical model.

---

# 34. Final Acceptance Criteria

The implementation is complete only when all of these are true:

* [ ] There is one canonical publishing pipeline.
* [ ] Instagram-style feed posting is removed/deprecated.
* [ ] Text posts default to Home.
* [ ] Image posts default to Home.
* [ ] Video posts default to Home.
* [ ] New posts default to `isReel = true`.
* [ ] Every published post can enter Home ranking.
* [ ] Home is the primary content destination.
* [ ] Home uses ranking rather than a simple chronological feed.
* [ ] Following ranking endpoint exists.
* [ ] For You ranking endpoint exists.
* [ ] Ranking logic lives in a dedicated service.
* [ ] Ranking supports pagination/infinite scrolling.
* [ ] Users can select a sound before publishing.
* [ ] Selected sounds are associated with the canonical post.
* [ ] Video publishing follows a TikTok-style processing flow.
* [ ] Drafts preserve selected sound where drafts exist.
* [ ] Legacy feed endpoints are removed, deprecated, or routed into the canonical pipeline.
* [ ] Duplicate Post/Reel records are avoided.
* [ ] Redis/cache is only used where ranking/recommendation caching provides value.
* [ ] No global Redis request is introduced.
* [ ] Existing security/moderation rules remain enforced.
* [ ] Existing API contracts are preserved where backward compatibility is required.
* [ ] Tests pass.
* [ ] Build passes.
* [ ] Type checks pass.
* [ ] Lint passes.

## Final Report

After implementation, report:

1. Files changed.
2. Old feed pipeline components removed/deprecated.
3. New canonical publishing pipeline.
4. New ranking endpoints.
5. New Home architecture.
6. Sound-selection implementation.
7. Database/schema changes.
8. Migration requirements.
9. Cache changes.
10. Tests run and results.
11. Any remaining technical debt or migration risks.

Do not claim completion unless the codebase has actually been inspected and the acceptance criteria have been verified.
