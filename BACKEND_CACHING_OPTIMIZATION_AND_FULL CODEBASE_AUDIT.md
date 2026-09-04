# Backend Caching Optimization & Full Codebase Audit

You are working on the Kruviq backend. Perform a **full codebase review and optimization**, with special focus on the current caching/Redis/Valkey implementation.

## Primary Objective

Optimize the backend so that caching is **NOT used globally or automatically on every request**.

Caching must only be used where it provides a measurable performance benefit and where the data is appropriate for caching.

Do NOT blindly add caching everywhere.

The goal is to significantly reduce unnecessary Redis/cache commands, prevent command-limit exhaustion, reduce connection pressure, reduce latency, and make the backend more predictable at scale.

---

# 1. Audit the Entire Backend First

Before modifying anything, inspect the entire backend codebase.

Identify:

* All Redis/Valkey/cache clients
* Every cache `GET`
* Every cache `SET`
* Every cache `DEL`
* Every `EXPIRE`
* Every `INCR`
* Every cache wrapper/helper
* Every middleware that interacts with cache
* Every service/repository using cache
* Every controller/route using cache
* Every background job using cache
* Every scheduled task using cache
* Every rate limiter using Redis
* Every session mechanism using Redis
* Every queue using Redis
* Every recommendation/ranking system using Redis
* Any global middleware that performs cache operations
* Any code that initializes or accesses Redis on every request
* Any code that creates a new Redis connection/client repeatedly
* Any cache implementation that performs multiple Redis commands for a single HTTP request

Create a clear map of:

```text
Route
  ↓
Controller
  ↓
Service
  ↓
Repository
  ↓
Cache usage
  ↓
Database
```

Determine exactly which endpoints are generating cache traffic.

Do not make assumptions. Trace the actual code paths.

---

# 2. Remove Global / Unnecessary Caching

If there is any pattern similar to:

```text
every request → Redis GET
```

or:

```text
global middleware → Redis lookup
```

or:

```text
every API endpoint → cache lookup
```

remove or refactor it unless there is a strong technical reason for it.

Caching should NOT be automatically applied to:

* authentication requests
* profile reads
* ordinary CRUD endpoints
* comments
* likes
* follows
* notifications
* settings
* admin endpoints
* simple database lookups
* one-off queries
* endpoints where the database query is already cheap
* endpoints where data changes too frequently for caching to provide value

Do not cache simply because Redis is available.

---

# 3. Make Caching Feature-Specific

Caching should be explicitly enabled at the service/feature level.

Use a structure conceptually similar to:

```text
Cache
 ├── Feed Cache
 ├── Reels Ranking Cache
 ├── Recommendation Cache
 ├── Post Cache
 └── [Other proven high-value caches]
```

Do NOT create a generic system where every endpoint automatically gets cached.

The application should explicitly decide:

```text
This feature requires caching → use cache
This feature does not require caching → go directly to database/service
```

---

# 4. Prioritize These Features

Focus caching optimization primarily on the following areas.

## A. Home Feed

The home feed is a high-priority cache candidate.

Investigate:

* feed generation
* feed pagination
* candidate selection
* ranking
* personalized feed generation
* expensive joins
* repeated queries
* repeated recommendation calculations

Use caching where appropriate.

Prefer caching expensive computed results rather than caching every underlying database query.

Example:

```text
GET /home/feed

→ check feed cache
→ if valid: return cached feed
→ if missing/expired:
      generate feed
      cache result
      return feed
```

Use sensible TTLs.

Do not continuously refresh the cache on every request.

---

# 5. Reels Ranking

Reels ranking is another high-priority cache candidate.

Investigate:

* ranking calculations
* candidate generation
* engagement scoring
* trending calculations
* recommendation calculations
* expensive aggregation queries

Cache expensive ranking results where appropriate.

For example:

```text
reels:ranking:{region}:{category}:{page}
```

or an equivalent strategy appropriate to the existing architecture.

Avoid generating a new ranking calculation for every request if the ranking does not need to change every second.

Use TTL-based caching and/or controlled invalidation.

---

# 6. Recommendation System

Review the recommendation system carefully.

Cache expensive recommendation computations such as:

```text
user → recommended posts
user → recommended reels
user → recommended creators
user → suggested accounts
```

Prefer:

```text
user-specific recommendation cache
```

over repeatedly calculating recommendations on every request.

Example conceptual key:

```text
recommendations:user:{userId}
```

Use an appropriate TTL and invalidate/refresh only when necessary.

Do not blindly cache every recommendation query.

---

# 7. Posting / Post Processing

Review the posting pipeline.

Determine whether caching is actually beneficial for:

* post creation
* post retrieval
* post metadata
* post counters
* media processing state
* feed propagation
* post visibility
* post ranking

Do NOT cache the entire posting request simply because Redis is available.

If caching is useful, use it for specific expensive operations.

For example:

```text
POST /posts

database write
    ↓
invalidate relevant feed/post cache
    ↓
background processing
```

rather than:

```text
POST /posts
    ↓
Redis SET
    ↓
Redis GET
    ↓
Redis GET
    ↓
Redis SET
```

Avoid unnecessary cache round trips.

---

# 8. Cache Invalidation Must Be Explicit

Review all existing cache invalidation logic.

Avoid excessive patterns such as:

```text
SET
GET
SET
EXPIRE
GET
DEL
SET
```

for a single request unless genuinely required.

Where possible, use fewer cache commands.

When database state changes, invalidate only the affected cache.

For example:

```text
new post
    ↓
invalidate affected feed cache
```

not:

```text
new post
    ↓
flush entire cache
```

Never use global cache flushing for ordinary application operations.

Avoid:

```text
FLUSHALL
```

or:

```text
FLUSHDB
```

in application request paths.

---

# 9. Prevent Infinite / Repeated Cache Requests

Search specifically for bugs that can cause repeated cache access.

Look for:

* recursive cache calls
* retry loops
* retry-without-backoff
* middleware loops
* cache misses triggering repeated requests
* cache refresh loops
* polling loops
* recursive recommendation generation
* cache stampedes
* multiple services requesting the same cache key
* duplicate cache reads within a single request
* N+1 Redis operations
* cache calls inside database iteration loops

For example, detect patterns like:

```javascript
for (const item of items) {
    await redis.get(...)
}
```

If this creates hundreds/thousands of Redis commands per request, redesign it.

Where appropriate, use:

* pipelining
* batching
* `MGET`
* bulk operations
* local request-scoped memoization
* database-side aggregation
* precomputed results

But do not optimize by batching operations that should not exist in the first place.

---

# 10. Add Request-Scoped Memoization

If the same service needs the same value multiple times during a SINGLE request, avoid requesting Redis repeatedly.

For example, instead of:

```text
service A → Redis GET user
service B → Redis GET user
service C → Redis GET user
```

use request-scoped memoization:

```text
request
   ↓
load user once
   ↓
reuse value throughout request
```

This should be separate from persistent Redis caching.

Do not turn every request into a Redis request simply to implement memoization.

---

# 11. Redis/Valkey Client Architecture

Review how the cache client is initialized.

There should generally be a reusable connection/client rather than:

```text
request
 → create Redis client
 → connect
 → command
 → disconnect
```

for every request.

Look for:

* repeated client creation
* unnecessary reconnects
* connection leaks
* excessive connection pools
* duplicate Redis clients
* clients initialized by multiple modules

Consolidate the cache client architecture where appropriate.

---

# 12. Cache Only Expensive or High-Frequency Operations

For every proposed cache, answer:

1. Is this operation expensive?
2. Is it requested frequently?
3. Is the result reused?
4. Can stale data be tolerated?
5. What is the appropriate TTL?
6. What invalidates it?
7. How many Redis commands does this save?
8. Is Redis actually faster/cheaper than querying the database?

If the answer is mostly "no", do not cache it.

---

# 13. Prefer Fewer Cache Commands

Optimize cache operations.

Bad:

```text
GET
EXISTS
TTL
GET
SET
EXPIRE
```

if the application can accomplish the same thing with fewer commands.

Avoid unnecessary existence checks.

Avoid unnecessary TTL checks.

Avoid reading a value merely to determine whether it exists if the operation can handle a miss directly.

Use atomic Redis/Valkey operations where appropriate.

---

# 14. Cache Stampede Protection

For expensive feed/ranking/recommendation caches, implement protection against many simultaneous requests rebuilding the same cache.

Example:

```text
100 users/request workers
        ↓
cache miss
        ↓
DO NOT generate 100 rankings
        ↓
one worker generates result
        ↓
others wait/use result
```

Consider an appropriate locking/single-flight mechanism only for expensive operations.

Do not introduce Redis locks everywhere.

Locks themselves create Redis traffic and complexity.

---

# 15. TTL Strategy

Review every existing TTL.

Do not use one global TTL for everything.

Use feature-specific TTLs based on data volatility.

Conceptually:

```text
Home feed:
short/medium TTL

Reels ranking:
short TTL

Recommendations:
medium TTL

Static/slow-changing metadata:
longer TTL
```

Choose actual TTL values based on the application's behavior and existing requirements.

Do not arbitrarily set extremely short TTLs that cause constant cache misses and rebuilds.

For example, avoid blindly doing:

```text
EXPIRE key 5
```

if this causes the backend to regenerate the same expensive data every few seconds.

---

# 16. Avoid Caching Highly Volatile Data

Do not automatically cache:

* likes
* comments
* follow state
* online presence
* notification counts
* rapidly changing counters
* request-specific authorization state

unless profiling demonstrates a clear benefit.

For counters, consider whether the source of truth should remain the database and whether aggregation/precomputation is more appropriate.

---

# 17. Cache Key Design

Audit all cache keys.

Keys must be:

* deterministic
* namespaced
* bounded
* predictable
* invalidatable
* resistant to collisions

Prefer patterns like:

```text
feed:user:{userId}:{page}
reels:ranking:{region}:{page}
recommendations:user:{userId}
post:{postId}
```

Avoid:

```text
random-key
```

or keys containing uncontrolled user input.

Review whether excessive key cardinality is causing memory growth.

---

# 18. Measure Before and After

Add instrumentation where appropriate.

Track:

```text
cache_hits
cache_misses
cache_gets
cache_sets
cache_deletes
cache_errors
cache_latency
cache_commands_per_request
```

Also measure:

```text
Redis commands/request
Redis commands/minute
Redis connections
cache hit ratio
database query reduction
endpoint latency
```

The goal is not simply to increase cache hit rate.

The goal is:

```text
FEWER UNNECESSARY CACHE COMMANDS
+
LOWER DATABASE LOAD
+
LOWER LATENCY
+
LOWER REDIS COST
```

A cache hit that was unnecessary in the first place is not an optimization.

---

# 19. Create a Cache Policy

Create a centralized policy/documentation explaining which features are allowed to use caching.

For example:

```text
CACHE POLICY

Home Feed
  ENABLED
  Reason: expensive personalized feed generation
  TTL: feature-specific
  Invalidation: controlled

Reels Ranking
  ENABLED
  Reason: expensive ranking computation
  TTL: feature-specific

Recommendations
  ENABLED
  Reason: expensive recommendation computation
  TTL: feature-specific

Posts
  SELECTIVE
  Only cache expensive/high-frequency reads

Authentication
  NO GENERAL CACHE

Comments
  NO GENERAL CACHE

Likes
  NO GENERAL CACHE

Follows
  NO GENERAL CACHE

Notifications
  NO GENERAL CACHE

Settings
  NO GENERAL CACHE
```

Adjust this based on what the codebase actually demonstrates.

---

# 20. Do Not Over-Engineer

Do not replace one caching problem with another abstraction nightmare.

Do NOT introduce:

* unnecessary caching layers
* multiple Redis clients
* multiple cache providers
* complex distributed locks
* caching for every repository method
* automatic caching decorators everywhere
* global cache middleware
* excessive event-driven invalidation

Keep the architecture simple.

The preferred architecture is:

```text
HTTP Request
     ↓
Feature Controller
     ↓
Feature Service
     ↓
 ┌───────────────┐
 │ Cache needed? │
 └───────┬───────┘
         │
     YES │ NO
         │
         ↓
      Cache       Database
         │
         ↓
      Database
```

Caching should be a deliberate decision made by the feature/service, not a default behavior of the entire backend.

---

# 21. Code Changes

After completing the audit:

1. Remove unnecessary global cache middleware.
2. Remove redundant Redis calls.
3. Remove duplicate cache reads within requests.
4. Remove unnecessary cache writes.
5. Remove unnecessary TTL operations.
6. Remove cache calls from endpoints that do not benefit from caching.
7. Consolidate Redis/Valkey client initialization.
8. Optimize cache key design.
9. Optimize TTLs.
10. Add caching only to proven high-value features.
11. Prioritize:

* posting-related expensive operations
* home feed
* reels ranking
* recommendations

12. Add appropriate invalidation.
13. Add cache metrics.
14. Protect expensive cache rebuilds from stampedes.
15. Preserve existing API contracts and application behavior.

---

# 22. Important Safety Rule

Do NOT make broad destructive changes without understanding dependencies.

Do not:

```text
FLUSHALL
FLUSHDB
```

Do not delete existing caching infrastructure until you understand what depends on it.

Do not change database schemas unless necessary.

Do not change authentication/security behavior.

Do not break API response formats.

Do not remove functionality merely to reduce Redis usage.

Optimize the implementation while preserving behavior.

---

# 23. Final Audit Report

After making changes, provide a concise report containing:

### A. Problems Found

List every significant caching problem discovered.

Example:

```text
- Global Redis middleware caused a Redis GET on ~90% of API requests.
- Recommendation endpoint performed 7 Redis operations/request.
- Feed generation had no cache protection against concurrent rebuilds.
- Redis client was initialized in multiple modules.
- Several endpoints cached cheap database queries unnecessarily.
```

### B. Changes Made

List the exact files/modules changed and what was changed.

### C. Caching Now Used By

Provide a table:

| Feature         | Cache     | TTL | Reason                             |
| --------------- | --------- | --- | ---------------------------------- |
| Home Feed       | Yes       | X   | Expensive personalized computation |
| Reels Ranking   | Yes       | X   | Expensive ranking                  |
| Recommendations | Yes       | X   | Expensive computation              |
| Posting         | Selective | X   | Only expensive operations          |
| Comments        | No        | —   | Not worthwhile                     |
| Likes           | No        | —   | Highly volatile                    |
| Settings        | No        | —   | Cheap database access              |

Use the actual values discovered/implemented rather than inventing them.

### D. Redis Command Reduction

Estimate or measure:

```text
Before:
X commands/request

After:
Y commands/request

Reduction:
Z%
```

Only provide measured values if instrumentation/data is available. Clearly label estimates as estimates.

### E. Remaining Risks

Identify anything that still needs monitoring or optimization.

### F. Validation

Run the existing:

* unit tests
* integration tests
* lint
* type checks
* build
* relevant backend tests

Fix regressions caused by the optimization.

Do not stop after changing the cache layer. Verify that the application still works correctly.

## Final Principle

**Redis/Valkey should be an optimization for expensive, reusable computation—not a mandatory step in every backend request.**

The final architecture should minimize cache commands while retaining caching where it materially improves Kruviq's performance, especially for **home feed generation, reels ranking, recommendations, and genuinely expensive posting-related operations**.
