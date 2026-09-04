# KRUVIQ — COMPLETE BACKEND ARCHITECTURE, PERFORMANCE, SECURITY & HIGH-CONCURRENCY AUDIT

You are performing a **full production-grade audit and optimization of the entire Kruviq backend codebase**.

This is NOT a superficial code review.

You must inspect the actual backend implementation, database schema, queries, services, controllers, repositories, background jobs, queues, caching, authentication, authorization, media processing, ranking, recommendations, notifications, analytics, WebSocket/realtime functionality, external integrations, API contracts, and infrastructure configuration.

The objective is to determine whether the backend is:

* architecturally correct
* production-standard
* secure
* performant
* scalable
* memory efficient
* database efficient
* cache efficient
* concurrency-safe
* resilient under failure
* capable of handling high request volume
* capable of handling high concurrent users
* capable of handling large amounts of content
* capable of handling high-volume video interactions
* capable of horizontal scaling

Then **fix the problems you find**.

Do not simply produce a report saying something is wrong.

If a problem can safely be fixed, fix it.

If a change requires a migration, implement the migration.

If a change could break existing clients, preserve compatibility where practical and clearly document the migration path.

Do not claim that something is optimized unless you actually inspected and verified the relevant code.

---

# 1. PRIMARY OBJECTIVE

Perform a complete audit using this principle:

```text
CORRECTNESS
    ↓
SECURITY
    ↓
DATABASE EFFICIENCY
    ↓
CONCURRENCY SAFETY
    ↓
MEMORY EFFICIENCY
    ↓
CACHE EFFICIENCY
    ↓
ASYNC PROCESSING
    ↓
API PERFORMANCE
    ↓
HORIZONTAL SCALABILITY
    ↓
OBSERVABILITY
```

Do not optimize code that is architecturally incorrect.

First establish whether the current architecture is correct.

Then optimize it.

---

# 2. FIRST: UNDERSTAND THE ENTIRE BACKEND

Before changing code, inspect the complete backend architecture.

Identify:

```text
application entrypoints
controllers
routes
middleware
services
repositories
database layer
ORM/query builder
models/entities
DTOs
validators
authentication
authorization
cache
Redis/Valkey
queues
workers
background jobs
WebSockets
notifications
media processing
file storage
CDN
ranking
recommendations
analytics
search
rate limiting
logging
monitoring
configuration
environment handling
external APIs
scheduled jobs
cron jobs
database migrations
tests
```

Determine:

```text
WHAT HANDLES WHAT
```

Create an internal dependency map before making major architectural changes.

Do not blindly refactor files without understanding how they interact.

---

# 3. ARCHITECTURAL CONSISTENCY

Check whether the backend follows a clear separation of responsibilities.

Controllers should primarily handle:

```text
request
authentication context
validation
service invocation
response
```

Business logic should live in services/domain layers.

Database access should be isolated through repositories/data-access layers where that architecture is already used.

Do not allow controllers to contain:

```text
complex ranking
large database queries
business rules
transaction orchestration
cache orchestration
heavy processing
```

unless there is a deliberate architectural reason.

Look for:

```text
fat controllers
fat repositories
god services
circular dependencies
duplicated business logic
duplicated validation
duplicated queries
duplicated caching
duplicated ranking logic
```

Fix architectural inconsistencies where appropriate.

Do not introduce unnecessary abstraction purely for the sake of abstraction.

---

# 4. DATABASE AUDIT

Perform a complete database audit.

Inspect every major model/table.

Check:

```text
primary keys
foreign keys
unique constraints
indexes
composite indexes
nullable fields
defaults
enum usage
relationships
cascade behavior
soft deletes
timestamps
data types
large columns
JSON fields
denormalization
```

Determine whether the schema can support high concurrency.

---

# 5. DATABASE INDEX AUDIT

Inspect every high-frequency query.

For each important query determine:

```text
Does the query use an index?
Is the index selective?
Is the index order correct?
Is a composite index required?
Is the query scanning too many rows?
Is sorting happening in memory?
Is filtering happening after fetching unnecessary rows?
```

Pay particular attention to:

```text
Home
For You
Following
ranking
recommendations
hashtags
likes
comments
follows
followers
notifications
messages
profiles
search
views
watch events
saves
shares
```

Do not blindly add indexes.

Every index has:

```text
write cost
storage cost
maintenance cost
```

Only create indexes that provide measurable query value.

Remove redundant indexes where safe.

---

# 6. N+1 QUERY AUDIT

Search the entire backend for N+1 query patterns.

Examples:

```text
fetch 100 posts
    ↓
query author 100 times
```

or:

```text
fetch 100 videos
    ↓
query likes for each video
    ↓
query comments for each video
    ↓
query creator for each video
```

Replace these with:

```text
JOIN
batch query
IN query
prefetch
aggregation
projection
```

where appropriate.

Do not solve N+1 problems by blindly caching every object.

---

# 7. QUERY PERFORMANCE

Audit all expensive queries.

Look for:

```text
SELECT *
large joins
unbounded queries
missing LIMIT
large OFFSET
unnecessary ORDER BY
unindexed WHERE clauses
unnecessary COUNT(*)
repeated identical queries
large relation loading
unnecessary ORM population
```

Only select the fields required by the endpoint.

Do not retrieve:

```text
entire user objects
entire post objects
entire media objects
```

when only a few fields are required.

Use projections/selects where appropriate.

---

# 8. HOME FEED PERFORMANCE

Home is one of the most important backend paths.

It must NOT perform:

```text
request
→ fetch entire posts table
→ fetch entire users table
→ calculate everything
→ sort everything
→ return first 20
```

Instead:

```text
Home request
      ↓
Candidate generation
      ↓
Eligibility filtering
      ↓
Feature retrieval
      ↓
Ranking
      ↓
Diversity
      ↓
Top N
      ↓
Response
```

Use bounded candidate sets.

Never rank the entire content database for every request.

---

# 9. RANKING PERFORMANCE

Audit:

```text
For You
Following
Home
Recommendations
Hashtag ranking
Trending
```

The database is:

```text
SOURCE OF CANDIDATES
```

The ranking system decides:

```text
WHAT THE USER SEES
```

Do not return raw database results as a ranking response.

Ranking must be efficient enough to operate under concurrent traffic.

Use:

```text
bounded candidate generation
precomputed aggregates
efficient feature retrieval
normalized scoring
limited sorting
cursor pagination
```

Avoid expensive per-item database calls.

---

# 10. RANKING SIGNALS

Where available, inspect and correctly use:

```text
watch time
completion
rewatches
likes
comments
shares
saves
follows
views
creator relationship
mutual relationship
freshness
negative feedback
skips
user interests
```

Do not fabricate signals that do not exist.

Do not calculate expensive signals synchronously if they can be computed asynchronously.

---

# 11. RANKING MATH

Review the mathematical ranking implementation.

Ensure it is:

```text
deterministic
bounded
normalized
configurable
explainable
efficient
```

Avoid raw-count domination.

For example, normalize large counts using appropriate transformations such as:

```text
log(1 + x)
```

where appropriate.

Watch-time calculations should avoid division-by-zero and should be bounded.

Freshness should use controlled decay rather than making all old content irrelevant.

Negative signals should be applied consistently.

Do not put arbitrary magic numbers throughout the codebase.

Centralize ranking weights/configuration.

---

# 12. CACHE AUDIT

Perform a complete cache audit.

Do NOT assume:

```text
more Redis = better performance
```

Inspect every Redis/cache call.

Determine:

```text
why is this cached?
what is the cache key?
what is the TTL?
how large is the value?
how often is it read?
how often is it invalidated?
what happens on cache failure?
```

Remove unnecessary caching.

---

# 13. SELECTIVE CACHING ONLY

Cache expensive reusable computations.

Good candidates may include:

```text
For You ranking
Following ranking
recommendation computation
hashtag/trending computation
expensive aggregate calculations
```

Do NOT blindly cache:

```text
every GET request
every Post request
every User request
every endpoint
every database row
```

Redis/cache should not become a mandatory dependency for ordinary CRUD operations unless required.

The application should degrade gracefully when cache is temporarily unavailable.

---

# 14. CACHE STAMPEDE PROTECTION

Check for cache stampede problems.

Example:

```text
cache expires
      ↓
10,000 requests arrive
      ↓
10,000 database queries
```

Implement appropriate protection where necessary:

```text
request coalescing
distributed locking
single-flight
stale-while-revalidate
background refresh
```

Do not introduce distributed locks unnecessarily.

Use the simplest correct mechanism.

---

# 15. CACHE KEY DESIGN

Audit cache keys.

They must be:

```text
deterministic
namespaced
collision-safe
bounded
versionable
```

Examples:

```text
ranking:v1:for-you:{userId}:{cursor}
ranking:v1:following:{userId}:{cursor}
recommendations:v1:{userId}
hashtag:v1:{hashtag}:{cursor}
```

Do not put unbounded user-controlled data directly into cache keys.

Avoid extremely large cache values.

---

# 16. CACHE INVALIDATION

Audit invalidation.

Check whether stale data can remain indefinitely.

Review invalidation for:

```text
profile changes
follow/unfollow
block/unblock
post deletion
post privacy changes
moderation
ranking changes
sound usage
recommendation changes
```

Prefer TTL plus targeted invalidation rather than trying to invalidate everything globally.

---

# 17. REDIS COMMAND EFFICIENCY

Search for:

```text
N+1 Redis calls
loops containing Redis calls
GET inside loops
HGET inside loops
individual writes inside loops
unnecessary EXISTS
duplicate reads
```

Prefer batching/pipelining where appropriate.

Bad:

```text
for each item:
    redis.get(...)
```

Better:

```text
MGET
pipeline
batch
```

where supported.

Do not use Redis as a replacement for proper database design.

---

# 18. DATABASE CONNECTION POOL

Inspect the database connection pool.

Verify:

```text
maximum connections
minimum connections
idle timeout
connection timeout
acquisition timeout
pool behavior under concurrency
```

Make sure the configured pool is compatible with:

```text
number of application instances
database connection limits
expected concurrency
background workers
admin processes
```

Do not simply increase the pool size.

An oversized pool can make the database less stable under load.

---

# 19. CONNECTION LEAK AUDIT

Search for:

```text
connections not released
transactions not committed
transactions not rolled back
query streams not closed
file handles not closed
HTTP connections not reused
```

Every resource must have a predictable lifecycle.

Pay particular attention to:

```text
database
Redis
HTTP clients
file storage
media processing
queues
WebSockets
```

---

# 20. TRANSACTION AUDIT

Audit every transaction.

Check:

```text
transaction boundaries
isolation level
lock duration
deadlocks
rollback handling
partial failures
nested transactions
```

Transactions should be:

```text
as short as possible
```

Do not perform slow external API calls while holding database transactions.

Do not perform video processing inside database transactions.

---

# 21. CONCURRENCY SAFETY

This is critical.

Search for race conditions around:

```text
likes
views
followers
following
notifications
counters
sound usage
post publishing
drafts
wallet/credits if present
user limits
ranking events
```

Look for code such as:

```text
read value
modify value in application
write value
```

that can lose updates under concurrency.

Prefer atomic database operations such as:

```text
increment
decrement
upsert
unique constraint
ON CONFLICT
atomic update
```

where appropriate.

---

# 22. IDEMPOTENCY

Audit operations that may be retried.

Especially:

```text
publishing
payments if present
likes
follows
comments
upload completion
background jobs
notifications
analytics events
```

Repeated requests should not accidentally create duplicate records.

Use:

```text
idempotency keys
unique constraints
deduplication
job identifiers
```

where appropriate.

---

# 23. LIKE / FOLLOW / VIEW CONCURRENCY

Explicitly test concurrent operations.

For example:

```text
100 concurrent likes
100 concurrent follows
100 concurrent view events
```

Verify counters and relationships remain correct.

Do not rely on:

```text
application-level read → increment → save
```

when concurrent writes are possible.

---

# 24. VIDEO VIEW / WATCH EVENT INGESTION

Video watch events can become extremely high volume.

Do NOT synchronously perform expensive database operations for every playback event.

Audit the architecture.

Prefer:

```text
Client
 ↓
Event ingestion
 ↓
Queue/buffer
 ↓
Batch processing
 ↓
Aggregates
 ↓
Ranking features
```

where the existing architecture supports this.

Do not block playback on ranking analytics.

---

# 25. BACKGROUND JOBS

Audit all background jobs.

Check:

```text
retry strategy
backoff
dead-letter behavior
idempotency
timeouts
concurrency
job visibility
duplicate processing
failure handling
```

A failed job should not create infinite retry loops.

Use exponential backoff where appropriate.

---

# 26. QUEUE CONCURRENCY

For every worker determine:

```text
how many jobs can run simultaneously?
what resource does each job consume?
can concurrency overload the database?
can concurrency overload CPU?
can concurrency overload memory?
```

Do not maximize worker concurrency blindly.

For CPU-heavy work:

```text
video encoding
image generation
media rendering
```

worker concurrency should account for CPU/memory capacity.

---

# 27. MEDIA PROCESSING

Audit:

```text
video upload
transcoding
encoding
thumbnail generation
text overlay rendering
audio mixing
image processing
storage
CDN
```

Never perform expensive media processing directly inside normal API request handlers if it can be asynchronous.

Use:

```text
upload
→ job
→ worker
→ processing
→ final asset
```

Ensure temporary files are cleaned up.

Ensure failed jobs do not leak storage.

---

# 28. MEMORY USAGE

Search for memory-heavy patterns:

```text
loading entire tables
loading entire files into memory
Buffer.concat on huge files
large JSON serialization
unbounded arrays
large ORM relation graphs
in-memory sorting of huge datasets
large cache values
memory leaks
```

Use:

```text
streaming
pagination
bounded arrays
projections
chunking
backpressure
```

where appropriate.

---

# 29. FILE UPLOADS

Audit upload security and performance.

Validate:

```text
file size
MIME type
actual file signature
extension
ownership
storage path
permissions
```

Do not trust client-provided MIME types.

Prevent:

```text
path traversal
malicious files
unbounded uploads
memory exhaustion
storage abuse
```

Uploads should stream directly to appropriate storage where possible.

Do not unnecessarily load large videos into application memory.

---

# 30. API PERFORMANCE

Audit every high-traffic API.

Look for:

```text
unnecessary serialization
large responses
duplicate queries
large nested objects
unbounded arrays
missing pagination
expensive synchronous work
```

Return only the fields required by the client.

Use DTOs/response projections where appropriate.

---

# 31. PAGINATION

All large collections must be paginated.

Pay particular attention to:

```text
Home
For You
Following
comments
followers
following
notifications
search
recommendations
hashtags
user posts
```

Prefer cursor pagination.

Avoid large:

```text
OFFSET
```

queries.

Cursor ordering must be deterministic.

---

# 32. API RESPONSE SIZE

Audit response payloads.

Avoid returning:

```text
full user profile
full post object
all comments
all likes
all media metadata
```

when the client only needs a subset.

Large responses increase:

```text
CPU
memory
network bandwidth
serialization time
mobile data usage
latency
```

---

# 33. HTTP CLIENT / EXTERNAL API AUDIT

Audit every external API call.

Check:

```text
timeouts
retries
backoff
connection reuse
circuit breakers
response limits
error handling
rate limits
```

Never allow an external service to hang an API request indefinitely.

Set explicit timeouts.

Do not retry non-idempotent requests blindly.

---

# 34. RATE LIMITING

Audit rate limiting.

Protect high-risk endpoints:

```text
login
signup
password reset
OTP
upload
publish
comments
likes
follows
messages
search
recommendations
```

Rate limiting must work correctly when multiple application instances are running.

Do not implement an in-memory limiter that only works on one server unless explicitly intended.

---

# 35. AUTHENTICATION

Audit:

```text
token validation
session management
refresh tokens
password handling
OAuth if present
token expiration
logout
revocation
```

Never trust client-supplied:

```text
userId
role
permissions
ownership
moderation state
ranking score
```

The server must derive sensitive identity and authorization state.

---

# 36. AUTHORIZATION

Every protected resource must verify ownership/access.

Audit:

```text
posts
media
drafts
comments
messages
sounds
profiles
private accounts
moderation resources
admin resources
```

Check for IDOR vulnerabilities such as:

```text
GET /resource/{id}
```

returning data without verifying that the authenticated user has access.

---

# 37. SECURITY AUDIT

Search for:

```text
SQL injection
NoSQL injection
command injection
path traversal
SSRF
XSS
CSRF where relevant
unsafe deserialization
prototype pollution
mass assignment
authorization bypass
rate-limit bypass
file upload abuse
secret exposure
```

Validate and sanitize all external input.

Do not trust frontend validation.

---

# 38. SECRETS / CONFIGURATION

Audit:

```text
.env handling
API keys
JWT secrets
database credentials
storage credentials
third-party credentials
logging
```

Never log:

```text
passwords
tokens
refresh tokens
API secrets
private credentials
```

Ensure production secrets are not committed to source control.

---

# 39. ERROR HANDLING

Ensure errors are:

```text
consistent
safe
structured
observable
```

Do not expose internal stack traces to clients in production.

Do not swallow errors silently.

Distinguish:

```text
client error
authentication error
authorization error
validation error
database failure
external service failure
internal server error
```

---

# 40. LOGGING

Audit logging volume.

Do not log every request with enormous payloads if unnecessary.

Avoid logging sensitive information.

Logs should help diagnose:

```text
latency
errors
database failures
queue failures
ranking failures
cache failures
media failures
authentication failures
```

Use structured logs where supported.

---

# 41. OBSERVABILITY

The backend should expose enough telemetry to identify bottlenecks.

Track at minimum:

```text
request latency
error rate
database latency
database pool usage
Redis latency
Redis errors
cache hit rate
cache miss rate
queue depth
job failures
worker utilization
memory
CPU
event ingestion
ranking latency
media processing latency
```

Do not add expensive logging to every hot path.

Use metrics instead.

---

# 42. SLOW REQUEST DETECTION

Implement or verify a mechanism for identifying slow endpoints.

Identify:

```text
p50
p95
p99
```

latency where infrastructure supports it.

Do not optimize only average latency.

High concurrency problems often appear at:

```text
p95
p99
```

---

# 43. DATABASE SLOW QUERY MONITORING

Identify slow queries.

For important queries inspect:

```text
query plan
index usage
rows scanned
rows returned
sort operations
join strategy
```

Use the database's native query-analysis capabilities where available.

Do not guess about database performance when the query plan can be inspected.

---

# 44. DEADLOCK / LOCK CONTENTION

Look for:

```text
long transactions
row locks
table locks
competing updates
counter contention
```

Especially inspect:

```text
likes
views
follows
notifications
counters
ranking aggregates
```

Reduce lock duration.

Use atomic operations.

Avoid unnecessary transactions.

---

# 45. HIGH-CONCURRENCY DESIGN

Assume Kruviq can eventually run:

```text
multiple API instances
multiple workers
multiple background processors
multiple WebSocket instances
```

The backend must not depend on:

```text
local memory state
local filesystem state
single-process variables
```

for critical application state.

State that must be shared across instances should live in appropriate shared infrastructure.

---

# 46. HORIZONTAL SCALING

Check whether the API is stateless.

The API should ideally be horizontally scalable:

```text
Load Balancer
     ↓
API 1
API 2
API 3
API 4
     ↓
Shared Database
Shared Cache
Shared Queue
Shared Storage
```

Do not introduce architecture that requires sticky sessions unless genuinely necessary.

If WebSockets require sticky sessions, document the requirement and verify the scaling strategy.

---

# 47. WEBSOCKET / REALTIME AUDIT

If Kruviq uses WebSockets/realtime:

Audit:

```text
connection lifecycle
authentication
reconnection
heartbeat
memory usage
broadcast fanout
presence
horizontal scaling
```

Do not keep unbounded connection state in process memory.

Ensure disconnected clients are cleaned up.

---

# 48. NOTIFICATION SYSTEM

Audit notifications.

Do not perform large notification fanout synchronously inside user actions.

Bad:

```text
User posts
 ↓
query 100,000 followers
 ↓
insert 100,000 notifications
 ↓
return HTTP response
```

Prefer:

```text
User posts
 ↓
transaction/event
 ↓
queue
 ↓
background notification processing
```

Use batching where appropriate.

---

# 49. SEARCH

Audit search.

Ensure search does not perform:

```text
SELECT *
FROM massive_table
WHERE LOWER(name) LIKE '%query%'
```

on every request if the dataset is large.

Use the existing search infrastructure appropriately.

Ensure search requests are:

```text
paginated
rate limited
bounded
```

---

# 50. COUNTERS AND AGGREGATES

Audit counters such as:

```text
views
likes
comments
followers
following
shares
saves
sound usage
```

Determine whether counters are:

```text
synchronously maintained
asynchronously maintained
eventually consistent
derived from source records
```

Do not perform expensive COUNT queries on every request if a safe aggregate can be maintained.

However, do not sacrifice correctness simply to avoid a COUNT query.

---

# 51. EVENTUAL CONSISTENCY

Identify places where eventual consistency is acceptable.

Examples:

```text
view counts
recommendation aggregates
ranking features
sound usage counts
analytics
notifications
```

Do not force everything to be strongly consistent if it causes unnecessary contention.

But preserve strong consistency for:

```text
ownership
permissions
financial data if present
security
critical relationships
```

---

# 52. DATABASE WRITE LOAD

Audit write amplification.

Look for one user action causing:

```text
1 request
→ 10 database writes
→ 5 Redis writes
→ 3 analytics writes
→ 4 notification writes
```

Determine which operations can become asynchronous.

Do not move security-critical writes into asynchronous processing merely for performance.

---

# 53. API TIMEOUTS

Every expensive dependency should have a timeout.

Audit:

```text
database
Redis
HTTP
storage
queue
media processing
external APIs
```

Never allow indefinite waiting.

---

# 54. RETRY STRATEGY

Retries must be intentional.

Avoid:

```text
request fails
→ retry
→ retry
→ retry
→ retry
```

which can amplify outages.

Use:

```text
bounded retries
exponential backoff
jitter
idempotency
```

where appropriate.

---

# 55. FAILURE / DEGRADATION STRATEGY

Determine what happens when:

```text
Redis is down
database is slow
queue is down
storage is unavailable
external API is unavailable
ranking service fails
analytics service fails
```

The application should degrade gracefully where possible.

For example:

```text
Ranking cache unavailable
        ↓
calculate from database/candidate source
```

rather than:

```text
Redis unavailable
        ↓
entire Home API fails
```

Do not create dangerous fallbacks that expose unauthorized content.

---

# 56. HOTSPOT IDENTIFICATION

Find high-contention resources.

Potential hotspots:

```text
popular videos
viral posts
popular creators
global trending hashtags
notification fanout
view counters
like counters
sound usage
home ranking
```

Design these paths for concurrency.

Avoid a single database row becoming a write bottleneck if traffic becomes extremely high.

---

# 57. HOT KEY AUDIT

If Redis is used, identify hot keys.

Example:

```text
trending:global
```

receiving millions of requests.

Determine whether hot keys need:

```text
local short-lived caching
replication
precomputation
request coalescing
TTL jitter
```

Do not automatically add complexity.

---

# 58. PRECOMPUTATION

Determine what should be calculated:

```text
on request
```

versus:

```text
in background
```

Candidates for precomputation may include:

```text
ranking aggregates
trending hashtags
creator statistics
recommendation features
video metadata
```

Avoid calculating expensive global statistics repeatedly during API requests.

---

# 59. HOT PATH IDENTIFICATION

Identify the most important production hot paths.

At minimum:

```text
authentication
Home
For You
Following
video playback metadata
video upload
video publishing
likes
comments
follows
notifications
search
recommendations
```

For each hot path document:

```text
DB queries
Redis operations
external calls
CPU work
memory behavior
latency risks
failure risks
```

Optimize the hot paths first.

---

# 60. CODE QUALITY

Audit for:

```text
dead code
unused imports
duplicate services
duplicate repositories
dead endpoints
legacy feed logic
unused cache logic
unused models
temporary debugging code
TODOs affecting production behavior
```

Remove dead code where safe.

Do not delete code merely because it looks unused without verifying references.

---

# 61. TYPES AND VALIDATION

Ensure request data is strongly validated.

Audit:

```text
DTOs
schemas
query params
path params
body
headers
file uploads
```

Do not trust inferred types alone at runtime.

Validate:

```text
IDs
pagination cursors
limits
sort options
enum values
file metadata
sound IDs
post IDs
```

Set reasonable maximum values.

---

# 62. PAGINATION LIMIT PROTECTION

Never allow clients to request:

```text
limit=1000000
```

Set server-side limits.

For example:

```text
defaultLimit
maxLimit
```

should be centrally defined.

Do not allow arbitrary database extraction through pagination parameters.

---

# 63. DOS / RESOURCE EXHAUSTION

Audit endpoints for resource exhaustion.

Potential attacks:

```text
huge request body
huge file
huge pagination limit
expensive search query
expensive regex
massive JSON
repeated recommendation requests
rapid publishing
rapid view events
connection exhaustion
```

Add appropriate limits.

---

# 64. DEPENDENCY AUDIT

Inspect dependency versions.

Identify:

```text
outdated dependencies
known vulnerable packages
duplicate packages
unused packages
unnecessary heavy dependencies
```

Do not upgrade major versions blindly.

If a security issue exists, address it safely and verify compatibility.

---

# 65. BUILD / RUNTIME CONFIGURATION

Audit production configuration for:

```text
NODE_ENV / environment mode
connection pools
worker concurrency
HTTP keep-alive
compression
request limits
timeouts
logging
GC/memory configuration
cluster configuration
```

Do not optimize runtime flags without evidence.

---

# 66. GRACEFUL SHUTDOWN

The application must handle shutdown correctly.

On shutdown:

```text
stop accepting new requests
finish safe in-flight work
stop workers
close queue connections
close Redis
close database pool
close WebSockets where appropriate
exit cleanly
```

Do not terminate while leaving transactions or jobs in an inconsistent state.

---

# 67. HEALTH CHECKS

Provide appropriate health/readiness checks.

Distinguish:

```text
liveness
readiness
```

Do not make a health check perform expensive queries.

Readiness should verify critical dependencies required for the instance to serve traffic.

---

# 68. BACKPRESSURE

Check whether the backend has backpressure mechanisms.

High concurrency must not simply cause:

```text
more requests
→ more database queries
→ more workers
→ more memory
→ crash
```

Use:

```text
queues
bounded concurrency
rate limits
connection pools
request limits
```

where appropriate.

---

# 69. LOAD TESTING

Do not claim high-concurrency readiness without testing.

Create or update load tests for critical endpoints.

Test at increasing concurrency:

```text
10 users
50 users
100 users
500 users
1,000 users
5,000+ concurrent requests/users
```

Use realistic traffic patterns rather than only hammering one endpoint.

Test:

```text
Home
For You
Following
publish
likes
follows
comments
video metadata
recommendations
search
```

Use the actual infrastructure limits available to the project.

Do not fabricate benchmark results.

---

# 70. CONCURRENCY TESTING

Add tests for race conditions.

Examples:

```text
100 simultaneous likes
100 simultaneous follows
100 simultaneous view events
multiple simultaneous publishes
duplicate publish requests
simultaneous draft updates
simultaneous notifications
```

Verify:

```text
no duplicate records
correct counters
correct relationships
no lost updates
no deadlocks
```

---

# 71. DATABASE LOAD TESTING

Measure:

```text
queries per second
connection utilization
CPU
memory
lock contention
slow queries
```

under load.

Identify whether the bottleneck is:

```text
API
database
Redis
queue
CPU
network
storage
```

Do not assume Redis is always the bottleneck.

---

# 72. CACHE LOAD TESTING

Measure:

```text
cache hit rate
cache miss rate
GET latency
SET latency
memory usage
hot keys
evictions
connection usage
```

Ensure cache traffic does not become more expensive than the database operations it was intended to replace.

---

# 73. RANKING LOAD TESTING

Test ranking with realistic candidate pools.

Do not benchmark only:

```text
100 posts
```

Test with representative production-scale datasets.

Measure:

```text
candidate generation latency
feature retrieval latency
scoring latency
sorting latency
total ranking latency
database load
cache load
```

---

# 74. PERFORMANCE BUDGETS

Define practical performance targets based on the actual architecture.

For example:

```text
simple API endpoint → low latency
Home/ranking → bounded predictable latency
database queries → individually measurable
cache operations → low latency
media processing → asynchronous
```

Do not invent arbitrary guarantees such as:

```text
every request must always be <50ms
```

without considering the actual infrastructure.

Use measurable p50/p95/p99 targets.

---

# 75. REGRESSION SAFETY

Before modifying architecture:

```text
understand current behavior
identify dependencies
write/update tests
make change
run tests
run build
run type checking
run lint
run migrations
```

Do not introduce a large refactor with no validation.

---

# 76. MIGRATION SAFETY

For database changes:

```text
migration must be reversible where practical
existing production data must remain safe
new defaults must be compatible
indexes must be created safely
large backfills must not block production
```

For large data migrations, prefer:

```text
batch processing
background migration
incremental backfill
```

instead of locking an entire table unnecessarily.

---

# 77. BACKWARD COMPATIBILITY

Do not unnecessarily break existing clients.

If an endpoint must change:

```text
preserve old endpoint temporarily
route it through the new service
deprecate it
```

Do not maintain two completely separate implementations.

---

# 78. OBSERVABILITY FOR NEW OPTIMIZATIONS

Whenever you introduce:

```text
cache
queue
batching
async processing
precomputation
ranking optimization
database optimization
```

make it measurable.

Add appropriate metrics/logging so the team can determine whether the optimization actually works.

---

# 79. NO SUPERFICIAL OPTIMIZATION

Do NOT do things such as:

```text
add Redis everywhere
add indexes everywhere
increase DB pool size
increase worker concurrency
add more caching
add more threads
add more database replicas
```

without evidence.

Every optimization must have a reason.

The goal is:

```text
LESS WORK
+
LESS I/O
+
LESS CONTENTION
+
LESS MEMORY
+
LESS LATENCY
=
MORE CONCURRENCY
```

---

# 80. PRODUCTION READINESS SCORE

After the audit, internally classify the backend across:

```text
Architecture
Database
Caching
Concurrency
Security
API performance
Ranking
Media processing
Background jobs
Observability
Scalability
Testing
```

Use:

```text
CRITICAL
HIGH
MEDIUM
LOW
GOOD
```

for issues.

Do not give a high score simply because the code compiles.

---

# 81. REQUIRED IMPLEMENTATION PROCESS

Follow this sequence:

```text
PHASE 1
Inspect entire codebase
        ↓
PHASE 2
Map architecture
        ↓
PHASE 3
Identify correctness/security issues
        ↓
PHASE 4
Identify performance bottlenecks
        ↓
PHASE 5
Identify concurrency risks
        ↓
PHASE 6
Identify database problems
        ↓
PHASE 7
Identify cache problems
        ↓
PHASE 8
Identify async/queue problems
        ↓
PHASE 9
Implement safe fixes
        ↓
PHASE 10
Add/update tests
        ↓
PHASE 11
Run benchmarks/load tests where available
        ↓
PHASE 12
Run migration validation
        ↓
PHASE 13
Run build/typecheck/lint
        ↓
PHASE 14
Final architecture review
```

Do not stop after identifying problems.

Fix the highest-value issues.

---

# 82. PRIORITIZATION

Prioritize:

```text
P0 — security/data-loss/correctness/concurrency failures
P1 — major production bottlenecks
P2 — scalability/performance improvements
P3 — maintainability improvements
P4 — cosmetic/refactoring improvements
```

Do not spend significant time polishing P4 issues while P0/P1 problems remain.

---

# 83. REQUIRED VERIFICATION

After modifications run all available:

```text
unit tests
integration tests
end-to-end tests
type checking
lint
build
database migration validation
```

Also run:

```text
load tests
concurrency tests
query analysis
```

where infrastructure supports them.

Fix failures caused by your changes.

Do not ignore flaky tests without investigating them.

---

# 84. FINAL ARCHITECTURE REQUIREMENT

The final backend should conceptually support:

```text
                    ┌───────────────┐
                    │    CLIENT     │
                    └───────┬───────┘
                            ↓
                    ┌───────────────┐
                    │ API / Gateway │
                    └───────┬───────┘
                            ↓
              ┌──────────────────────────┐
              │ Stateless Application    │
              │ Services                 │
              └───────────┬──────────────┘
                          ↓
          ┌───────────────┼────────────────┐
          ↓               ↓                ↓
      DATABASE          CACHE            QUEUE
          ↓               ↓                ↓
      Persistent       Selective        Workers
        Data            Cache              ↓
                                      Media/Analytics/
                                      Notifications/
                                      Ranking
```

The exact architecture must follow the existing Kruviq technology stack.

Do not introduce infrastructure that the project does not need.

---

# 85. MOST IMPORTANT RULES

Remember these rules throughout the audit:

### RULE 1

Do not guess.

Inspect the actual code.

### RULE 2

Do not claim something is optimized without evidence.

### RULE 3

Do not add Redis everywhere.

### RULE 4

Do not rank the entire database on every request.

### RULE 5

Do not perform expensive work synchronously when it can safely be asynchronous.

### RULE 6

Do not trust client-controlled security fields.

### RULE 7

Do not use application-level read/modify/write for high-concurrency counters when atomic operations are required.

### RULE 8

Do not increase database connection pools blindly.

### RULE 9

Do not introduce unnecessary microservices.

### RULE 10

Do not introduce unnecessary ML infrastructure.

### RULE 11

Do not optimize average latency while ignoring p95/p99.

### RULE 12

Do not break existing production data.

### RULE 13

Do not remove legacy code until its usage has been verified.

### RULE 14

Do not create duplicate Post/Reel/Feed pipelines
