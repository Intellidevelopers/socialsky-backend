# Kruviq Redis/Upstash Audit & Real-Time Video Stats Endpoint - Product Requirements Document

## Overview
- **Summary**: Perform a strict root-cause Redis/Upstash backend audit for SocialSky backend, fix the sources of idle-app Redis command growth, unbounded data accumulation, and excessive SCAN-based cache invalidation. In parallel, separate video engagement stats (likes, comments, bookmarks, shares, views counts) from the general post-fetch pipeline into a dedicated, lightweight endpoint that the frontend Right Vertical Action buttons can poll independently in real time without stale counts or UI flicker.
- **Purpose**: Stop Redis command/bandwidth/storage leakage under idle app conditions caused by unbounded data structures, cache invalidation storms, missing TTLs, and accumulated BullMQ artifacts. Fix ranking dead code (`sharesCount` always 0). Deliver real-time stats for action buttons without requiring a full post re-fetch.
- **Target Users**: Backend infrastructure, Kruviq engineering, frontend mobile Reels UI.

## Goals
- Identify and fix every root cause of rising Redis commands / storage / bandwidth during app idle periods.
- Add appropriate TTLs, deduplication, bounded structures, queue cleanup, and efficient cache invalidation.
- Increment `sharesCount` on Post when a share occurs so ranking/share buttons display accurate values.
- Bound the `viewedBy` MongoDB array (which currently grows unbounded and has a broken `expires` subdocument setting).
- Eliminate per-action full-Redis-SCAN storms triggered by `delPattern` calls.
- Prevent orphan `online_users` entries from accumulating forever in Redis.
- Create a dedicated `GET /posts/:id/stats` endpoint that returns only `{ likesCount, commentsCount, bookmarksCount, sharesCount, viewsCount, isLiked, isBookmarked }` with a short cache TTL.
- Expose a `bookmarksCount` field on posts responses where missing (currently only likes/comments/views are computed in `formatPost`).
- Add a `GET /posts/:ids/stats` batch variant so the frontend can refresh stats for multiple visible reels in a single request.
- Frontend ReelRightActions integrates with the new stats endpoint for independent, low-flicker real-time updates of like/comment/bookmark/share/view counts.

## Non-Goals
- Not removing any existing functionality (no feature removal).
- Not flushing/dropping any Redis databases blind (only targeted, correct cleanup).
- Not changing feed/ranking algorithms beyond fixing `sharesCount` weights that already exist.
- Not rewriting BullMQ to another queue library.
- Not implementing WebSocket push for stats; pull-based polling only for this phase.

## Background & Context

### Redis / Upstash Audit Evidence (collected from `socialsky-backend` repo)

1. **MongoDB `viewedBy` grows unbounded forever (broken TTL on subdocument)**.
   `posts.schema.ts` declares `viewedBy: [{ ..., viewedAt: { type: Date, default: Date.now, expires: '7d' } }]`.
   MongoDB TTL indexes only work on top-level documents, NOT embedded array elements. The `expires` setting inside a sub-schema does not create a TTL index that removes individual array entries. Every `incrementViews` call (both via `/:id/view` endpoint and the side-effect call inside `getPost`) does a `$push` into `viewedBy`, so the array grows forever for every post that receives views, which in turn makes DB updates slower, payloads larger, and — because `incrementViews` in the repository path also reads the array via findOneAndUpdate filter — every view does more work over time.
   File refs: [posts.schema.ts](file:///c:/dev/socialsky-backend/src/modules/posts/posts.schema.ts#L280-L293), [posts.repository.ts](file:///c:/dev/socialsky-backend/src/modules/posts/posts.repository.ts#L433-L462).

2. **Per-action Redis SCAN storms via `cacheService.delPattern()`**.
   Every user action (like/unlike `posts.service.ts:662-664`, bookmark/unbookmark `709-711`, comment `823-824`, reply `986`, delete comment/reply `967-986`) triggers both:
   ```ts
   cacheService.delPattern(`ranking:*:${userId}:*`);
   cacheService.delPattern(`feed:v2:*:${userId}:*`);
   ```
   `delPattern` is implemented as `for await (const key of redisClient.scanIterator({ MATCH: pattern, COUNT: 100 })) keys.push(key); await redisClient.del(keys);`.
   `SCAN` iterates the **entire Redis keyspace** O(total keys) per call. In practice, a single like triggers 2 full keyspace scans. When users/bots are active (and even when the app is "idle" from a human perspective but crawlers/health checks run), this produces hundreds to thousands of Redis commands per action instead of the ~2 needed to actually delete the relevant caches.
   File refs: [cache.service.ts](file:///c:/dev/socialsky-backend/src/shared/services/cache.service.ts#L180-L206), [posts.service.ts](file:///c:/dev/socialsky-backend/src/modules/posts/posts.service.ts).

3. **`online_users` Redis hash has no TTL and only cleans up on "clean" disconnect**.
   `chat.service.ts setUserOnline` does `hSet('online_users', userId, socketId)` on connect, and `setUserOffline` does `hDel` on explicit disconnect. If the user's connection drops uncleanly (app crash, network blip, socket server restart), the entry persists in the hash **forever**. Every `getStories` call then runs `hmGet('online_users', targetUserIds)` against this growing hash, and `getOnlineUsers` does `hKeys` returning unbounded result sets.
   File refs: [chat.service.ts](file:///c:/dev/socialsky-backend/src/modules/chat/chat.service.ts#L16-L76), [story.service.ts](file:///c:/dev/socialsky-backend/src/modules/story/story.service.ts#L136-L155).

4. **Three independent Redis connections multiply traffic**.
   The codebase opens three separate Redis connections:
   - [redis.ts](file:///c:/dev/socialsky-backend/src/config/redis.ts) → Node-Redis `createClient`.
   - [queue.service.ts](file:///c:/dev/socialsky-backend/src/shared/queues/queue.service.ts#L5-L11) → new `IORedis` for BullMQ queues.
   - [workers/index.ts](file:///c:/dev/socialsky-backend/src/shared/workers/index.ts#L26-L32) → another new `IORedis` for workers.
   Each connection has its own reconnect loop, keepalive, heartbeats, and command overhead. On a single-server deployment this triples the per-process Redis command/bandwidth baseline and increases Upstash billable commands by ~3x even when idle (heartbeat PINGs, reconnect checks).

5. **BullMQ completed/failed job retention is very high; repeatable jobs accumulate old repeat entries**.
   `defaultJobOptions` sets `removeOnComplete: 1000, removeOnFail: 5000`. The `notificationProcessing` queue uses `removeOnComplete: 500, removeOnFail: 1000`. BullMQ stores each completed/failed job as a hash in Redis plus sorted-set entries per queue state. With the every-15-minute `recompute-trending-hashtags` repeatable job plus notification and analytics jobs, the 1000/5000 keep policy causes Redis to retain up to thousands of job hash payloads and associated ZSET entries that are rarely useful. `scheduleTrendingHashtagsRefresh` removes old repeatable job keys on startup (good) but only runs on server start (so repeatable meta accumulates across deployments if server never restarts cleanly).
   File refs: [queue.service.ts](file:///c:/dev/socialsky-backend/src/shared/queues/queue.service.ts#L42-L110), [workers/index.ts](file:///c:/dev/socialsky-backend/src/shared/workers/index.ts).

6. **`scheduleGlobalFeedRefresh()` does nothing (wasteful startup call)**.
   The function is called in `server.ts:32` on every server start. It removes all repeatable jobs on the `feedRefresh` queue but never actually schedules a replacement job. This produces at least two Redis round-trips (getRepeatableJobs + removeRepeatableByKey per existing job) for zero benefit.
   File refs: [queue.service.ts](file:///c:/dev/socialsky-backend/src/shared/queues/queue.service.ts#L69-L79), [server.ts](file:///c:/dev/socialsky-backend/src/server.ts#L28-L38).

7. **`sharesCount` is never incremented on share → broken ranking weights & always-0 share count UI**.
   `IPost.sharesCount` is defined, `Post` schema has the field default 0, ranking weights assign `share: 0.10`, and `formatRankedPost` reads it. But the `share.service.ts shareToChat` method never does `$inc: { sharesCount: 1 }` or equivalent on the target post when the shared target type is `post`/`reel`. Result: share count is always 0 in the UI and ranking's share weight is a dead lever.
   File refs: [share.service.ts](file:///c:/dev/socialsky-backend/src/modules/share/share.service.ts#L27-L131), [posts.interface.ts](file:///c:/dev/socialsky-backend/src/modules/posts/posts.interface.ts#L139), [ranking.config.ts](file:///c:/dev/socialsky-backend/src/modules/ranking/ranking.config.ts#L8-L17).

8. **`bookmarksCount` is never computed on the formatted post response**.
   `formatPost` at `posts.service.ts:99-155` computes `likesCount`, `commentsCount`, `viewsCount`, `isLiked`, `isBookmarked`, but NOT `bookmarksCount`. The frontend type `Post.bookmarksCount?` and `ReelRightActions` accept `bookmarksCount` prop but it's always undefined on feed posts so the action button shows "0". Only `likes` array length is exposed.
   File refs: [posts.service.ts](file:///c:/dev/socialsky-backend/src/modules/posts/posts.service.ts#L99-L155), [post.types.ts](file:///c:/dev/socialsky/types/post.types.ts#L69-L99).

9. **`cacheKeys.stats(id)` is defined but unused — perfect hook for the new endpoint**.
   `cache.service.ts:45` already reserves a `stats:${id}` key pattern but no code uses it. We will use this for the new dedicated stats endpoint cache.
   File refs: [cache.service.ts](file:///c:/dev/socialsky-backend/src/shared/services/cache.service.ts#L39-L48).

### Stats Endpoint Motivation (from frontend)

- Current flow: Like/Bookmark action endpoints return only `{ likesCount, isLiked }` / `{ isBookmarked }`. The share count, comment count, bookmark count, and view count for other visible reels on the screen are stale until the user re-fetches the feed or navigates.
- `ReelRightActions` component in the frontend accepts separate count props for each action but the feed only populates them once (feed fetch). No mechanism to refresh the 5 counts independently per reel on screen.
- Goal: one lightweight endpoint per post and one batch endpoint to refresh all currently visible reels counts in one round-trip with minimal DB work (count only, no embedded comment/author populates).

## Functional Requirements

### Redis Audit & Fixes

- **FR-1**: Stop the growth of the MongoDB `viewedBy` array. Replace the direct `$push viewedBy` path in `postRepository.incrementViews` with either a capped bounded array (keep last N entries per post per user dedup handled by Redis view dedup already) OR remove the DB-side tracking entirely since the Redis `viewDedup` key already enforces unique views per user. (The DB `viewedBy` field is also used only as a filter in `incrementViews` repository method and nowhere else for end-user reads.)
- **FR-2**: Eliminate full-Redis-SCAN on every engagement action. Replace `delPattern('ranking:*:${userId}:*')` / `delPattern('feed:v2:*:${userId}:*')` calls on each like/bookmark/comment with a targeted invalidation strategy: either (a) stop invalidating feeds on each action (they expire via TTL already — 60s ranking, 120s feed) and rely on natural TTL expiration + real-time socket events to the acting user, or (b) maintain a per-user index of currently cached feed keys so deletion is targeted via exact keys (no SCAN). Option (a) preferred for simplicity.
- **FR-3**: Add TTL + periodic cleanup to the `online_users` Redis hash. Either change to per-user string keys with `SET online:${userId} socketId EX 180` and a touch on user activity (so entries auto-expire on stale sessions), OR keep the hash but add a periodic sweep that compares hKeys to currently connected socket IDs and removes orphans. The chosen solution must not leak entries forever.
- **FR-4**: Consolidate at least two of the three Redis connections. BullMQ queues and workers currently each open their own IORedis; they can share one IORedis connection (BullMQ supports shared connections for queue + worker via the `connection` option). The general `redisClient` (Node-Redis) can remain separate since it's a different library, but document the two-library situation and ensure no IORedis duplicates.
- **FR-5**: Reduce BullMQ job retention to bounded levels and tighten repeatable-job meta cleanup. Set `removeOnComplete: 50` and `removeOnFail: 200` by default; trending-hashtags repeatable `removeOnComplete: true` already OK. Also remove the useless `scheduleGlobalFeedRefresh()` no-op call from server startup.
- **FR-6**: When a post/reel is shared via `shareToChat`, increment `sharesCount` by 1 on the target Post document (for type 'post' / 'reel'). Also on successful external share link generation (optional), or minimum on any tracked shareToChat. Result: `share` weight in ranking actually applies and Share action button displays the correct count.
- **FR-7**: Compute and return `bookmarksCount` in the standard post formatter `formatPost` and in the ranking formatter `formatRankedPost`, so the bookmark button count matches reality on feed items.
- **FR-8**: Ensure every cache-set operation uses a TTL. Audit the codebase for any `redisClient.set` call without `EX` / `EX` option, except for intentionally persistent keys (e.g., BullMQ internal keys are managed by BullMQ; we don't touch them).
- **FR-9**: `views:delta:${postId}` keys have no TTL currently. `incrementUniqueView` calls `redisClient.incr` on `viewDelta` without a TTL, relying on the analytics worker to `del` it after flushing. If the worker backlogs or crashes, delta keys accumulate. Set a TTL on the delta key (at least 24h matching VIEW_DEDUP TTL) when it is first written.

### Dedicated Stats Endpoint

- **FR-10**: Create `GET /api/v1/posts/:id/stats` (authenticated). Returns JSON:
  ```ts
  { likesCount: number; commentsCount: number; bookmarksCount: number; sharesCount: number; viewsCount: number; isLiked: boolean; isBookmarked: boolean }
  ```
  Counts must be computed efficiently from the post document without populating comments/replies content or user subdocuments (use `.size()` / aggregate `$project` for arrays; alternatively direct count via aggregation operators so we don't materialize the arrays).
- **FR-11**: Create `GET /api/v1/posts/stats?ids=id1,id2,...idN` (authenticated, N max 50). Returns a map/array of the same per-post stats for batch refresh of all visible reels on the feed. Must be one round-trip and one DB aggregation, not N serial queries.
- **FR-12**: Cache stats endpoint results with `cacheKeys.stats(id)` at 10-second TTL so rapid repeated polls are cheap. Invalidate `stats:${postId}` immediately inside `likePost`, `unlikePost`, `bookmarkPost`, `unbookmarkPost`, `addComment`, `deleteComment`, `addReply`, `deleteReply`, `likeComment`, `unlikeComment`, `incrementViews` flush success, and `shareToChat` post/reel increment.
- **FR-13**: Action endpoints (like, bookmark) should also return all five counts and the two is-flags in their HTTP response (instead of only likesCount today) so optimistic UI updates from the action response don't require a follow-up stats fetch for that post. Specifically, Like/Unlike and Bookmark/Unbookmark endpoint responses gain `{ commentsCount, bookmarksCount, sharesCount, viewsCount }`.
- **FR-14**: Shares endpoint should support `POST /share/external` (or parameterize existing) so when the user generates and shares a deep link externally and the frontend confirms the share intent was completed, it can call back to increment sharesCount on the post too. OR: simpler — increment sharesCount when generating a deep link and user confirms share callback. Document whichever route is chosen. At minimum `shareToChat` increments it.

### Frontend (c:/dev/socialsky)

- **FR-15**: Add new API wrappers in `api/post.api.ts`: `getPostStats(postId)` and `getPostsStats([...ids])` hitting the two new backend endpoints. Add matching `StatsResponse` TypeScript types in `types/post.types.ts`.
- **FR-16**: `ReelRightActions` props add a `postId: string` (required). Component mounts a polling timer every 15s OR whenever the currently active reel changes (visible callback), calling `getPostStats(postId)` and updating displayed counts via state. Polling MUST be paused when the screen is inactive and cancelled on unmount.
- **FR-17**: Feed-level batch refresh: `PostList` / home reel feed component hooks in to a `onVisibleItemsChange` callback when the currently visible reels change (PagerView page change, scroll), calls `getPostsStats(visiblePostIds)` and merges counts into the feed store without re-rendering video players or triggering flicker. Feed store (or zustand post store) supports `updatePostStats(postId, stats)` merge that updates only numeric count fields + isLiked/isBookmarked without touching media URLs etc.
- **FR-18**: Optimistic UI on action press (like, bookmark) already works; when the HTTP response from likePost/unlikePost/bookmarkPost/unbookmarkPost returns the new complete stats payload (FR-13), merge that into the stats state directly so no immediate re-poll is needed for the acted-upon post. Other visible reels still refresh on batch cadence.

## Non-Functional Requirements

- **NFR-1 (Redis command stability)**: After fixes, with NO user/bot traffic and one running server, the Redis commands/minute observed baseline should remain flat (below ~50 commands/minute) for at least 10 minutes. The previous trending hashtags 15-min job is still allowed its periodic spike but must not accumulate data.
- **NFR-2 (No SCAN storms)**: There must be zero `scanIterator` calls triggered on user engagement paths (like, comment, bookmark endpoints). The only allowed `scanIterator` call is a new low-frequency orphan cleanup job if we use one (≤ once per hour).
- **NFR-3 (No unbounded structures)**: Every newly written data structure in Redis has a TTL or is bounded by design. Documented exceptions: BullMQ internal queue bookkeeping is managed by the library but our `removeOnComplete/Fail` policy must keep it bounded.
- **NFR-4 (Stats endpoint perf)**: `GET /posts/:id/stats` completes in ≤ 20 ms p50 against a warm MongoDB for a single post. Batch stats `GET /posts/stats?ids=12` for 12 posts completes in ≤ 60 ms p50. Stats Redis cache hit response is ≤ 2 ms p50.
- **NFR-5 (Zero flicker on stats update)**: Merging stats into the existing feed state on the frontend must not cause the video element to remount; only number/text props on `ReelRightActions` should update. No full-post re-fetch for stats-only updates.
- **NFR-6 (No functionality lost)**: All existing endpoints keep identical behavior with the exception of the explicitly listed additional fields returned by like/bookmark/share responses. Existing auth flow, view counting, comment, share to chat, ranking behavior (except share weight now working) must remain intact.
- **NFR-7 (TypeScript strict)**: All new backend and frontend code TypeScript-compiles with zero type errors when running `tsc --noEmit` (or whatever project equivalent build step is).

## Constraints
- **Technical**: Backend uses Node-Redis for general ops + IORedis for BullMQ. Must not swap libraries. Frontend is Expo React Native (ReelRightActions already written, zustand stores in `/store`). MongoDB is the permanent store. All code paths must be safe if Redis is unavailable (in-memory fallbacks must exist, consistent with existing patterns in cache.service).
- **Business**: No blind Redis FLUSHDB/FLUSHALL. Existing cached data must expire naturally or be selectively deleted only by new code that knows the keys. No removal of the trending hashtags 15-min job — it is a feature requirement.
- **Dependencies**: Existing package versions only. Do not upgrade redis, ioredis, bullmq, mongoose or expo versions.

## Assumptions
- The user-facing view of share counts can be eventually consistent within ~10s (poll interval) for non-acted-upon posts. The acted post is instantly correct via HTTP response payload (FR-13).
- Feed cache TTL natural expiration is acceptable to replace eager invalidation on each like. Feed pages will be stale for at most 60s (ranking cache) / 120s (feed cache), which matches user expectations for a social feed and already matches the design intent in `CACHE_TTL` documentation. Socket realtime events already notify the acting user, so no stale UI for the acting user themselves.
- `viewedBy` MongoDB array entries were used only as a dedup guard in the repository's `incrementViews` method; since Redis `viewDedup:${postId}:${userId}` already provides exactly-once-per-24h view counting, we can safely cap/stop writing `viewedBy` without losing end-user-visible behavior.
- Socket `connect` / `disconnect` events fire for clean session joins/parts but we cannot rely on `disconnect` for crash/network drops; hence we need TTL on online presence.

## Open Questions
- [ ] For `viewedBy` array: Prefer option A (remove writes entirely, keep existing `views` numeric counter + Redis dedup) or option B (keep last 100 entries per post capped array)? Recommendation: Option A.
- [ ] External share increment: do we want a dedicated `/share/track` webhook/callback endpoint called by frontend after OS share sheet succeeds? Or is increment-on-generate-deep-link sufficient? Recommendation: increment both on `shareToChat` AND on generate share link click (best-effort), with a Redis dedup per user+post+type so repeat link generations don't inflate shares.
- [ ] Polling interval baseline: 15s acceptable? Recommendation: 15s default for background batch, plus immediate fetch after active post changes + 5s debounce for posts with recent activity.

## Acceptance Criteria

### AC-1: viewedBy array no longer grows without bound
- **Type**: `rule`
- **Given**: A post with existing views
- **When**: 1000 additional unique views are registered via the `/:id/view` endpoint for that post
- **Then**: The MongoDB `viewedBy` array for that post does not grow by 1000 entries; it either remains capped at a fixed upper bound (≤ 100) or is no longer written to at all and the views numeric field is incremented correctly
- **Pass Condition**: After running the scenario, `db.posts.findOne().viewedBy.length` is ≤ the documented cap or the code path no longer $pushes to viewedBy (verified via code review)
- **Evidence**: Postman curl exercise showing views count rises while viewedBy array length stays bounded + code diff of posts.repository.ts showing the change

### AC-2: No Redis SCAN on engagement action paths
- **Type**: `rule`
- **Given**: Backend running with `redisClient` MONITOR or command count metric enabled
- **When**: Hitting `POST /posts/:id/like`, `POST /posts/:id/bookmark`, `POST /posts/:id/comments` endpoints 10 times each
- **Then**: Zero invocations of `redisClient.scanIterator` or equivalent Redis SCAN family commands occur in those request paths
- **Pass Condition**: grep of the built src/ shows no `delPattern` call inside any engagement path function; and runtime MONITOR shows no SCAN commands during the test
- **Evidence**: Code search result (grep output) + runtime MONITOR capture snippet

### AC-3: online_users entries do not leak forever
- **Type**: `rule`
- **Given**: 100 users whose connections all terminate uncleanly (simulated by killing their sockets without sending the disconnect packet)
- **When**: A time interval of ≥ 2 × TTL passes (or 2 × sweep interval for hash approach)
- **Then**: No more than a small bounded number of orphan entries remain in Redis online_users data structure
- **Pass Condition**: For the new TTL-per-user scheme: after 2 × TTL, `KEYS online:*` count is 0 for those 100 users. For the sweep approach: sweep removes them and hLen returns 0 for those users.
- **Evidence**: Redis CLI output before/after + code diff of chat.service.ts online/offline writes

### AC-4: Shares count is incremented on post share and reflected in button UI
- **Type**: `rule`
- **Given**: A post with `sharesCount === 0`
- **When**: User calls `shareToChat` for that post to 3 different chats successfully
- **Then**: `Post.findById(postId).sharesCount` equals 3, the new stats endpoint returns `sharesCount: 3`, and ranking engine feature extraction reads `sharesCount = 3` (not 0) for that post
- **Pass Condition**: DB value matches, stats endpoint value matches (verified via curl), ranking.feature.service reads non-zero
- **Evidence**: Three curl commands (2 shares + stats GET) + DB document excerpt

### AC-5: BookmarksCount present on all formatted post responses
- **Type**: `rule`
- **Given**: A post with 5 users who bookmarked it
- **When**: Calling `GET /posts/:id` and `GET /posts` (feed), and the new stats endpoint
- **Then**: All three responses include `bookmarksCount: 5` for that post
- **Pass Condition**: Snippet of each curl JSON response showing the field and value
- **Evidence**: Three curl responses with the bookmarksCount field present and equal

### AC-6: Dedicated single stats endpoint works correctly with caching
- **Type**: `rule`
- **Given**: A post that has L users liked, C comments, B bookmarks, S shares, V views, current user has liked and bookmarked
- **When**: Calling `GET /posts/:id/stats` authenticated as current user twice within 5 seconds
- **Then**: Both calls return `{ likesCount:L, commentsCount:C, bookmarksCount:B, sharesCount:S, viewsCount:V, isLiked:true, isBookmarked:true }` identical values; and the 2nd call is a Redis cache hit for the stats key
- **Pass Condition**: JSON matches and cache service metrics show 1 miss followed by 1 hit; or MONITOR shows GET stats:id returning non-null second time
- **Evidence**: Two curl responses + cache.getMetrics() output or MONITOR snippet

### AC-7: Batch stats endpoint works with 50 post cap
- **Type**: `rule`
- **Given**: 60 posts with arbitrary counts
- **When**: Calling `GET /posts/stats?ids=<first-50-ids>` (authenticated) and then `GET /posts/stats?ids=<all-60-ids>`
- **Then**: First call returns 50 per-post stats correctly; second call either truncates to 50 or returns a 400 error with message "too many ids (max 50)" — behavior must be consistent and documented
- **Pass Condition**: 50 returned objects in first response; response size correct; no N+1 queries (verified by mongoose debug or Mongo profile showing 1 aggregate query, not 50 findOne calls)
- **Evidence**: Curl response of 50 ids + MongoDB query log showing 1 aggregation only

### AC-8: Action endpoint responses include full counts payload
- **Type**: `rule`
- **Given**: A post in known state (L=10, C=5, B=3, S=2, V=100) and a user who has NOT yet liked/bookmarked
- **When**: User calls `POST /posts/:id/like` then `POST /posts/:id/bookmark`
- **Then**: Like response JSON is `{ likesCount: 11, commentsCount: 5, bookmarksCount: 3, sharesCount: 2, viewsCount: 100, isLiked: true, isBookmarked: false }`. Bookmark response JSON is `{ likesCount: 11, commentsCount: 5, bookmarksCount: 4, sharesCount: 2, viewsCount: 100, isLiked: true, isBookmarked: true }`
- **Pass Condition**: Exact field set and values in the two response bodies as specified
- **Evidence**: Two curl response JSON snippets

### AC-9: Idle Redis commands/minute remains flat after fixes
- **Type**: `rubric`
- **Dimension**: Redis idle-baseline flatness
- **Scale**: 1-5
- **Anchors**: 1 = idle commands/minute > 1000 rising within 10 min; 3 = idle commands/minute 100-1000, flat but still high; 5 = idle commands/minute below ~50, completely flat after 10 min with no upward trend
- **Pass Threshold**: >= 4
- **Evidence**: Running 10-minute baseline measurement of Redis INFO commandstats (or Upstash metrics) after deployment, documented with screenshots or CLI output

### AC-10: Frontend ReelRightActions updates counts independently with no video flicker
- **Type**: `rubric`
- **Dimension**: Frontend stats integration quality
- **Scale**: 1-5
- **Anchors**: 1 = counts still only refresh on full feed reload, full video remount visible on stats refresh; 3 = polls but causes flicker or player reset; 5 = stats poll updates action counts every 15s for visible posts, acted post updates instantly after action response, no video remount/flicker during stat number changes
- **Pass Threshold**: >= 4
- **Evidence**: Demo screen recording or step-by-step screenshots + code links showing zustand state-merge update action (numeric prop-only) and polling start/stop hooks in ReelRightActions
