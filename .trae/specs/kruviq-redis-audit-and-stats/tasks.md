# Kruviq Redis Audit & Real-Time Stats Endpoint - Implementation Plan

## Task 1: Fix MongoDB viewedBy array unbounded growth (remove $push writes, use Redis dedup only)
- **Status**: `pending`
- **Priority**: high
- **Depends On**: None
- **Description**:
  - In `postRepository.incrementViews` (the direct DB path), remove the `$push: { viewedBy: { userId, viewedAt: new Date() } }` operation and the filter condition `'viewedBy.userId': { $ne: userId }` since Redis `viewDedup` key already enforces exactly-once-per-24h uniqueness.
  - Keep the `$inc: { views: 1 }` logic intact.
  - Update `posts.service.ts incrementViews` call path: if it calls the repository `incrementViews` method anywhere, make sure the dedup still happens via Redis first (it already does via `cacheService.incrementUniqueView` → that's the primary dedup, repository method was doing redundant dedup secondarily which no longer needs to consult viewedBy).
  - Add a helper `postRepository.trimViewedByIfNeeded` to optionally trim existing viewedBy arrays on post save, or add a one-time migration helper (capped to last 100 entries per post) to bound existing data; not a hard blocker for the fix since we stop new growth.
  - In `posts.schema.ts`, comment out or remove the misleading `expires: '7d'` on the `viewedBy.viewedAt` sub-field since it never worked and causes confusion.
- **Acceptance Criteria Addressed**: AC-1
- **Test Requirements**:
  - `rule` TR-1.1: After 1000 views to a post via `POST /posts/:id/view`, MongoDB post document `viewedBy.length` does not exceed the documented cap (≤ 100 or no new writes). Evidence: curl script + mongosh findOne showing array length.
  - `rule` TR-1.2: The `views` numeric counter still increments correctly and Redis dedup still works (second view by same user within 24h does not count). Evidence: two consecutive curl calls return same viewsCount on 2nd call.
- **Notes**: The postRepository method `incrementViews` at line 433-452 uses viewedBy filter; rewrite it to match what `incrementViewsBy` does (straightforward $inc on views) because dedup is handled one layer up (in `cacheService.incrementUniqueView` + queue flush).

## Task 2: Eliminate Redis SCAN storms by removing eager per-action delPattern invalidation on feed/ranking caches
- **Status**: `pending`
- **Priority**: high
- **Depends On**: None
- **Description**:
  - In `posts.service.ts`, remove all lines calling:
    - `cacheService.delPattern('ranking:*:${userId}:*')`
    - `cacheService.delPattern('feed:v2:*:${userId}:*')`
    - `cacheService.delPattern('feed:v2:global:*:${userId}:*')`
    from the following functions: `likePost`, `unlikePost`, `bookmarkPost`, `unbookmarkPost`, `notInterested`, `addComment`, `addReply`, `deleteComment`, `deleteReply`.
  - Keep only `cacheService.del([cacheKeys.post(postId)])` and `cacheKeys.stats(postId)` (once we add stats key) invalidation on each action so the single-post detail is not stale.
  - Feed and ranking caches will now naturally expire via their 60s / 120s / 300s TTLs as designed (and stated in CACHE_POLICY comments).
  - In `createPost`, keep the two `delPattern` calls only for the creator's own feed (they are reasonable at post creation time, not on every action). If we want to be fully SCAN-free at creation time too: replace `delPattern` with just `cacheService.del([cacheKeys.feed(...key-variants-known-to-exist)])` — but that is optional since createPost is infrequent compared to actions.
  - In `cacheService.delPattern`, add a warning-level logger line if delPattern is called with a feed/ranking pattern during request paths (to catch accidental re-introductions), or simply instrument call counts. Optional.
- **Acceptance Criteria Addressed**: AC-2
- **Test Requirements**:
  - `rule` TR-2.1: grep of `posts.service.ts` returns 0 `delPattern('ranking:` and 0 `delPattern('feed:v2:` invocations inside action functions (like, bookmark, comment). Evidence: grep output.
  - `rule` TR-2.2: When hitting POST like 10 times sequentially with redis MONITOR running, no SCAN commands appear. Evidence: MONITOR capture snippet showing SET/DEL/GET/HSET only.

## Task 3: Replace `online_users` hash with TTL-per-user string keys to prevent orphan accumulation
- **Status**: `pending`
- **Priority**: high
- **Depends On**: None
- **Description**:
  - In `chat.service.ts`:
    - `setUserOnline`: change from `hSet('online_users', userId, socketId)` to `set(`online:${userId}`, socketId, { EX: 180 })` (3 min TTL; also update in-memory map).
    - `setUserOffline`: change from `hDel('online_users', userId)` to `del(`online:${userId}`)`.
    - `getOnlineUsers`: change from `hKeys('online_users')` → use `SCAN 0 MATCH online:* COUNT 100` with a hard cap of max 200 users returned; truncate to `limit` provided (already bounded 1-100). Scan is OK here since it's an infrequent listing operation, not per-action. OR, if we want no SCAN here either: maintain a separate lightweight sorted set of recently-seen user IDs when they come online.
    - On every `getStories` call in `story.service.ts`: change the `hmGet('online_users', targetUserIds)` call into a pipeline/multi `GET online:${userId}` for each targetUserId. Number of target user IDs is the size of the stories groups (usually small < 50).
  - Update the in-memory fallback `onlineUsersInMemory` map correspondingly: add last-seen timestamp and a lazy 5-min eviction sweep on reads so memory also doesn't leak.
  - Add a "touch" call: `setUserOnline` should be called (or a new lightweight `touchUserOnline` helper that refreshes EX without overwriting) on every socket message receive for the sending user so active users stay online. Socket connect already calls setUserOnline; just extend or refresh on activity.
- **Acceptance Criteria Addressed**: AC-3
- **Test Requirements**:
  - `rule` TR-3.1: After 100 simulated user connects + simulated unclean disconnect (no disconnect packet), wait 2× TTL (6 minutes), then `KEYS online:*` count returns 0 for the simulated users. Evidence: redis-cli KEYS count before/after + TTL.
  - `rule` TR-3.2: `storyService.getStories` still correctly returns `isOnline` flag for users that are online. Evidence: curl + JSON snippet showing isOnline true for connected user.

## Task 4: Consolidate BullMQ IORedis connections (queue + workers share one IORedis) and remove startup no-op
- **Status**: `pending`
- **Priority**: medium
- **Depends On**: None
- **Description**:
  - Export the shared IORedis connection from a new singleton `src/shared/queues/bullmq.connection.ts` module, mirroring `config/redis.ts` pattern.
  - Update `queue.service.ts` to import and use the shared `bullmqConnection` object instead of creating its own.
  - Update `workers/index.ts` to import and use the same shared `bullmqConnection` object instead of creating its own.
  - Verify: only 2 Redis connections exist total — one Node-Redis for general ops, one IORedis for BullMQ — not 3.
  - In `server.ts`, remove the call to `queueService.scheduleGlobalFeedRefresh();` since the function only removes repeatable jobs without adding a new one (no-op waste on every startup).
  - In `queue.service.ts defaultJobOptions`: reduce `removeOnComplete` from 1000 → `50`, `removeOnFail` from 5000 → `200`. On `enqueuePushNotification`, keep removeOnComplete 500 → reduce to `100`, removeOnFail 1000 → reduce to `300`.
- **Acceptance Criteria Addressed**: FR-4, FR-5
- **Test Requirements**:
  - `rule` TR-4.1: After server startup, `redis-cli CLIENT LIST` shows at most 2 active client connections for the backend process (excluding redis-cli itself). Evidence: CLIENT LIST output filtered by addr=server-host.
  - `rule` TR-4.2: `scheduleGlobalFeedRefresh` call is removed from server startup; function itself may remain but is unused. Evidence: grep server.ts for scheduleGlobalFeedRefresh returns 0 matches.

## Task 5: Fix sharesCount never incremented + add Redis dedup; add bookmarksCount to formatters
- **Status**: `pending`
- **Priority**: high
- **Depends On**: None
- **Description**:
  - In `share.service.ts shareToChat`: when `type === 'post' || type === 'reel'`, run `Post.findByIdAndUpdate(targetObjectId, { $inc: { sharesCount: chatIds.length } or per-chat if looping })` — do one increment at the end for total successful chats (`results.filter(r => r.success).length`).
  - Also increment on `generateDeepLink` with a Redis dedup key `share:gen:${type}:${id}:${userId}` TTL 1 hour so repeat deep link generations don't spam count.
  - In `posts.service.ts formatPost`: add `bookmarksCount: bookmarks.length` to the returned object (currently missing — only likes/comments/views are computed). Also add `sharesCount: post.sharesCount || 0`.
  - In `ranking.service.ts formatRankedPost` (find it in ranking.service.ts after line 150): ensure `bookmarksCount` and `sharesCount` are included in the formatted ranked post object (grep for `formatRankedPost` — currently `sharesCount` is read but bookmarksCount wasn't in the frontend interface post type; verify and add both).
- **Acceptance Criteria Addressed**: AC-4, AC-5
- **Test Requirements**:
  - `rule` TR-5.1: After 3 successful `shareToChat` calls to different chatIds for the same post, db `Post.sharesCount` = 3, stats endpoint returns `sharesCount:3`, ranking extractFeatures reads sharesCount non-zero. Evidence: DB + curl outputs.
  - `rule` TR-5.2: `GET /posts/:id` JSON response includes `bookmarksCount: N` field equal to bookmarks array length, on both getPost and getFeed endpoints. Evidence: curl feed response snippet.

## Task 6: Add TTL to view delta keys and audit all redisClient.set() calls without TTL
- **Status**: `pending`
- **Priority**: high
- **Depends On**: None
- **Description**:
  - In `cacheService.incrementUniqueView`: before calling `redisClient.incr(cacheKeys.viewDelta(postId))`, wrap it in a small helper that does the incr followed by EXPIRE if this is a fresh key. Or use a Lua script via `redisClient.eval` to atomically `INCR` + `EXPIRE` when TTL not set. Simpler approach: after `incr`, call `redisClient.expire(cacheKeys.viewDelta(postId), 86400)` unconditionally (every time — idempotent; resets the 24h window to "from last incremented view"). The 24h matches `VIEW_DEDUP` TTL.
  - Run a code grep for every `redisClient.set(` call that does NOT pass `{ EX: N }` or `setEx`. Flag the ones that should have TTL (livestream already uses EX 24h on stream key, good; chat `online_users` we fixed in Task 3; token-blacklist, otp, rate-limit all have TTLs already; live `likes(streamId)` via `incrBy` — no TTL; live viewers/participants/gifts sorted sets — need TTL too since cleanupRedis is only called on endLive and can be missed on crash).
  - For livestream live:likes, live:viewers (set), live:participants (hash), live:gifts (zset), apply a background 48h expire on write operations (since cleanupRedis is called on endLive anyway, but if endLive is missed the keys expire after 2 days). Live likes `incrBy` → follow with expire 172800 unconditionally. Viewers SADD/SREM → SADD + EXPIRE 172800 each write. Same pattern.
- **Acceptance Criteria Addressed**: FR-8, FR-9
- **Test Requirements**:
  - `rule` TR-6.1: After incrementing a view on a post once and waiting a few seconds, `TTL views:delta:${postId}` returns 86400 (within a margin of error). Evidence: redis-cli TTL output.
  - `rule` TR-6.2: Grep codebase; any `redisClient.set` without EX is either BullMQ internal (excluded from audit) or is listed and justified in a code comment. Evidence: grep results.

## Task 7: Backend - Create GET /posts/:id/stats and GET /posts/stats batch endpoints + route + controller + service
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 5 (bookmarksCount/sharesCount in formatters, though not strictly — but stats endpoint needs efficient count computations regardless)
- **Description**:
  - In `posts.routes.ts`, add two new routes BEFORE other `/:id` routes to avoid param collision (place at top after authenticate or right before `/:id/comments/allowed`):
    - `router.get('/stats/batch', ..., postController.getBatchStats)` — query param `ids` as comma-separated list of 1..50 post ObjectIds.
    - `router.get('/:id/stats', validate(postIdParamSchema), postController.getPostStats)`.
  - In `posts.repository.ts`, add two methods:
    - `getStatsById(postId: ObjectId, requestingUserId: ObjectId)`: runs a single aggregation `$match: { _id: postId, isDeleted: false }`, then `$project: { likesCount: { $size: { $ifNull: ['$likes', []] } }, commentsCount: { $size: { $filter: { input: '$comments', as: 'c', cond: { $eq: ['$$c.isDeleted', false] } } } }, bookmarksCount: { $size: { $ifNull: ['$bookmarks', []] } }, sharesCount: { $ifNull: ['$sharesCount', 0] }, viewsCount: { $ifNull: ['$views', 0] }, isLiked: { $in: [requestingUserId, { $ifNull: ['$likes', []] }] }, isBookmarked: { $in: [requestingUserId, { $ifNull: ['$bookmarks', []] }] } }`. Returns exactly the stats object.
    - `getStatsByIds(postIds: ObjectId[], requestingUserId: ObjectId)`: same aggregation but `$match: { _id: { $in: postIds }, isDeleted: false }`, project the same fields plus `_id`, returns array for each existing post.
  - In `posts.service.ts`, add:
    - `getPostStats(postId: string, requestingUserId: Types.ObjectId)`: wraps `cacheService.getOrSet(cacheKeys.stats(postId), () => repository getStatsById, 10 seconds TTL)`. Returns the single stats object.
    - `getBatchStats(postIds: string[], requestingUserId: Types.ObjectId)`: validates postIds length (≤ 50, ≥ 1, all valid ObjectIds). Runs repository aggregation for all postIds in one query. Does NOT batch cache (would be complex); individual stats keys are already populated and subsequent individual calls hit cache, but batch itself can skip caching since the feed calls it once per scroll + only 12-30 posts at a time.
  - In `posts.controller.ts`: add `getPostStats` + `getBatchStats` handlers with standard `{ status, message, data }` response wrapper, with error middleware support.
- **Acceptance Criteria Addressed**: AC-6, AC-7
- **Test Requirements**:
  - `rule` TR-7.1: Curl `GET /posts/:id/stats` authenticated → JSON matches `PostStatsResponse` shape with exact 7 fields + counts correct vs DB. Second call within 10s is cache hit. Evidence: two curl responses + MONITOR/Trace showing second call is Redis GET.
  - `rule` TR-7.2: Curl `GET /posts/stats/batch?ids=id1,id2,...,id12` authenticated → array of 12 stats objects. MongoDB query profile shows exactly 1 aggregation, not 12 queries. Evidence: response + mongoose debug log or Atlas profiler output.

## Task 8: Expand action endpoint responses to include full stats payload; invalidate stats cache on each action
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 7 (service methods available), Task 5 (sharesCount)
- **Description**:
  - In `posts.service.ts`, for each action method listed below, after the DB update, instead of returning the minimal current object, fetch the post's full stats via repository `getStatsById(postId, userId)` (or direct synchronous computation from the returned post document if already available — the post returned by likePost already includes likes/bookmarks arrays so counts can be computed synchronously for free), and return all 7 fields plus isLiked/isBookmarked accordingly:
    - `likePost`: return `{ likesCount, commentsCount, bookmarksCount, sharesCount, viewsCount, isLiked: true, isBookmarked }`
    - `unlikePost`: same, isLiked false
    - `bookmarkPost`: return full stats + isBookmarked true
    - `unbookmarkPost`: same, isBookmarked false
  - In all these action methods, add `cacheService.del([cacheKeys.stats(postId)])` right after DB update. Also keep existing `cacheKeys.post(postId)` del.
  - In `addComment`, `deleteComment`, `addReply`, `deleteReply`: add the same `cacheKeys.stats(postId)` del; no need to expand comment action response unless the UI needs it (not in requirements; only post-level action endpoints need full stats).
  - In `share.service.ts shareToChat` after a successful post/reel share increment of sharesCount: call `cacheService.del([cacheKeys.stats(targetId)])` so next stats fetch has new count.
- **Acceptance Criteria Addressed**: AC-8, AC-6 (cache invalidation part)
- **Test Requirements**:
  - `rule` TR-8.1: `POST /posts/:id/like` authenticated returns JSON exactly matching specified 7 field shape (likesCount, commentsCount, bookmarksCount, sharesCount, viewsCount, isLiked, isBookmarked). Evidence: curl response JSON.
  - `rule` TR-8.2: After like, a subsequent `GET /posts/:id/stats` returns the updated count without waiting TTL. Evidence: pre/post curl responses showing counts incremented.

## Task 9: Frontend post.api.ts - add getPostStats + getPostsStatsBatch + TypeScript types
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 7 (backend endpoints exist)
- **Description**:
  - In `types/post.types.ts`, add interfaces:
    ```ts
    export interface PostStats {
      likesCount: number;
      commentsCount: number;
      bookmarksCount: number;
      sharesCount: number;
      viewsCount: number;
      isLiked: boolean;
      isBookmarked: boolean;
    }
    ```
    Update `LikePostResponse` and `BookmarkResponse` to extend or inline match PostStats (BookmarkResponse currently returns only isBookmarked; extend to include all 7 stats fields). Update `LikeCommentResponse` similarly if needed (comments endpoint spec doesn't require it; skip for now unless used).
  - In `api/post.api.ts`, add:
    ```ts
    export async function getPostStats(postId: string): Promise<PostStats>;
    export async function getPostsStatsBatch(postIds: string[]): Promise<Record<string, PostStats> | PostStats[]>;
    ```
  - Batch endpoint: the backend returns array of stats per post; map to Record<string, PostStats> keyed by post _id for easy frontend lookup. Make 10s max ids cap client-side too, matching server's guard (50 max).
- **Acceptance Criteria Addressed**: FR-15 (partially, types + API wrappers)
- **Test Requirements**:
  - `rule` TR-9.1: TypeScript compiles without `tsc` errors after adding the new types and API wrappers. Evidence: local `tsc --noEmit` command output.

## Task 10: Frontend - zustand store adds updatePostStats partial merge (no media remount)
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 9
- **Description**:
  - In `store/usePostStore.ts` (or `viewedPostsStore.ts` depending on which holds the feed items — check which store currently owns posts on the Reels feed home screen; likely in a zustand store holding items array), add an action:
    ```ts
    updatePostStats: (postId: string, patch: Partial<PostStats> & { isLiked?: boolean; isBookmarked?: boolean }) => void
    ```
  - Implementation: for the matched item in the stored items array, shallow-merge only the numeric count + boolean is-flag fields onto the item. DO NOT replace the item object; mutate only leaf properties or return a new item with media URIs copied (so referential equality for the video/media node is preserved, preventing video remount).
  - Expose also `updateManyStats(stats: Record<string, PostStats>)` for batch updates from the batch endpoint.
- **Acceptance Criteria Addressed**: NFR-5, FR-17
- **Test Requirements**:
  - `rule` TR-10.1: After applying `updatePostStats` to a feed item, React DevTools show that the video player component instance did not unmount/remount (key remains the same; item._id unchanged). Evidence: DevTools component tree before/after.

## Task 11: Frontend - ReelRightActions per-post polling + PostList batch stats refresh
- **Status**: `pending`
- **Priority**: high
- **Depends On**: Task 10
- **Description**:
  - Add new required prop `postId: string` to `ReelRightActionsProps` interface.
  - In `ReelRightActions`, add a `useEffect` that:
    - Starts a `setInterval` that calls `getPostStats(postId)` every 15 seconds ONLY when the current reel is visible (track via onViewableItemsChanged from the parent PagerView/FlatList). Pass an `isActive` prop or use a React Context "currentlyVisiblePostId" to pause polling for non-visible items.
    - On interval fire → fetch stats → call `updatePostStats(postId, fetchedStats)` on the zustand store.
    - Cleanup interval on unmount.
    - Additionally: immediately invoke stats fetch once on mount (when first becomes visible).
  - Add context/provider or zustand field for `currentlyVisiblePostIds: string[]` (batch, up to 12 at a time) exposed at the feed level.
  - In the parent feed component (PagerView that hosts ReelRightActions items):
    - Add a `useEffect` that when `visiblePostIds` changes (debounced 300ms), calls `getPostsStatsBatch(visiblePostIds)` → applies `updateManyStats` to store.
    - Repeat the batch refresh on a 20-second cadence for all currently visible posts (3-12 items) to keep them live without requiring 15s per-post polling if batch already covered it; can disable per-post polling for visible posts and rely on batch refresh to save bandwidth, whichever is simpler.
  - On action press (like, bookmark) — since the backend response now contains complete stats (Task 8), immediately call `updatePostStats(postId, response)` and cancel/reset the next scheduled poll (debounce) so we don't re-poll stale data.
- **Acceptance Criteria Addressed**: FR-16, FR-17, FR-18, AC-10
- **Test Requirements**:
  - `rule` TR-11.1: Simulate a like press; UI count updates synchronously from response; no flicker; next poll does not reset counts. Evidence: screen recording or step-by-step UI inspection.
  - `rubric` TR-11.2: Flicker-free real-time integration. Scale 1-5; anchors 1=no polling/flicker on every tick, 3=works but occasional flicker, 5=fully smooth with correctly pausing intervals on backgrounded screens. Threshold >=4. Evidence: dev run observation note.

## Task 12: Verification pass + Redis idle baseline measurement
- **Status**: `pending`
- **Priority**: medium
- **Depends On**: Tasks 1-11 completed
- **Description**:
  - Build backend with `npm run build`. Run `tsc --noEmit` on frontend. Fix any TypeScript compile errors.
  - Start the backend in dev mode with ENABLE_QUEUE_WORKERS=true.
  - Wait 10 minutes with zero API calls (no client connected except this test harness). Periodically capture Redis INFO stats or command count every minute.
  - Confirm trending hashtags job fires correctly at 15 min mark and that its completion does not leave extra keys.
  - Run the engagement action stress test (10 likes, 10 bookmarks, 10 comments) while capturing MONITOR output. Verify no SCAN commands appear.
  - Produce a final report (written to stdout + optionally saved in docs if allowed or in review.md completion evidence) enumerating:
    1. The exact source(s) of previously excessive Redis consumption.
    2. What code was changed for each root cause (file + line summary).
    3. Expected Redis behavior after the fix: flat commands/minute during idle, trending job spike at 15 min only, no SCAN per action.
- **Acceptance Criteria Addressed**: AC-9, NFR-1, NFR-2
- **Test Requirements**:
  - `rubric` TR-12.1: Idle flatness. Scale 1-5 as defined in AC-9. Score >= 4, rationale and evidence recorded.
  - `rule` TR-12.2: All prior acceptance criteria rule-based checks (TR-1.1 through TR-8.2) pass in a final end-to-end run. Evidence: consolidated curl script run with all outputs logged.
