# P2.4 · Creator insights

## Acceptance and local measurements

The route belongs to the authenticated account. The same loopback API and isolated MongoDB replica were exercised before and after implementation. The fixture includes two public posts by the creator, deleted, private, failed and processing posts, and a different owner's post with 1,000 views.

| Check | Before | After |
| --- | --- | --- |
| Authenticated `GET /posts/me/insights` | HTTP 404 | HTTP 200 and 329 B of JSON |
| Own content in the fixture | No creator aggregate | 2 posts, 30 views, 3 likes, 2 comments |
| Watch audience at 9 qualifying accounts | No creator aggregate | Withheld |
| Watch audience at 10 qualifying accounts | No creator aggregate | 10 |
| Keys examined for the same projected watch-history filter | 1,019 | 20 |
| Documents examined for that filter | 0 | 0 |

Every content count must equal its source fixture, including the per-format breakdown. The test requires anonymous access to return 401 and an attempted account selector to return 400. It checks ownership isolation, the latest 50 eligible posts, privacy suppression on either block direction, suspension and history deletion, no viewer identifiers, an HTTP body under 500 bytes on this fixture, and fewer keys plus documents examined.

## Meaning and limits

- Creator Studio links to a dedicated insights screen. It makes no earnings claims and requests no ad campaign or billing data. The private no-store endpoint takes its owner exclusively from authentication and rejects query parameters.
- Public posts with a ready or legacy processing state are selected by descending post ID. Up to 50 posts contribute all recorded views, unique likes per post and undeleted top-level comments. Format totals are computed from this same bounded sample. Views are activity counts, so repeat views are possible.
- Audience is a separate signal from views. Each qualifying non-owner with a retained watch-history entry on any selected post counts once. The query groups IDs inside MongoDB, excludes inactive or unverified accounts and blocks in both directions, then returns one count. It excludes cleared history, unmigrated legacy history and viewers without a recorded watch entry. History changes may reduce this value. The display and API both withhold counts below 10. There are no smaller per-format or per-post audience buckets. Opt-in playback troubleshooting logs stay separate.
- The app starts a request only when focused and foregrounded. On blur, account change or logout it clears results and cancels pending work. Empty, failed and withheld states are distinct. Retry is explicit.
- Apply the catalogued `watchhistoryitems` index `{postId:1,userId:1}` before enabling traffic. The explain comparison used a projected history filter over 1,000 unrelated rows, 18 cross-post matches and one excluded self entry, with the existing unique user-first key before adding the post-first key. This measures lookup selectivity. The separate active-account join, index write cost and whole endpoint latency on large audiences still need production-shaped load testing. The API limits query time, does no per-viewer application requests and fails closed on database errors.

## Reproduction

Run `node -r ts-node/register/transpile-only --test src/tests/creator-insights.test.ts` with `NODE_ENV=test` and `KRUVIQ_TEST_MONGO_URI` pointing to a disposable loopback replica using `?replicaSet=rs0`. The test owns a randomly named database. From mobile, run `node --test scripts/tests/creator-insights.test.cjs`. These adapter and local API results do not establish physical-device performance or production rollout readiness.
