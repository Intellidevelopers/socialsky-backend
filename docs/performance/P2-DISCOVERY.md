# P2.1 · Explore

## Acceptance and local measurements

The control is the P1 mobile behavior, which reused the first Home page for Explore. A signed-in synthetic viewer requested 20 recommended posts from the local API. The fixture contains 32 high-exposure posts from four creators, 12 other creators tagged with both #nigeria and #yoruba, and 10 other global creators. The treatment selects West Africa and Yoruba. A relevant creator is one of the 12 explicitly tagged authors. The same fixture exercises both paths.

| Check | Before | After |
| --- | ---: | ---: |
| Distinct matching creators on first page | 5 among 20 posts | 12 among 16 tiles |
| Home JSON response body | 27,436 B | 23,900–23,908 B |
| Additional Explore metadata on first visit | 0 B | 3,023 B |
| Combined JSON response bodies | 27,436 B | 26,923–26,931 B |
| Hidden Explore requests at launch | 0 | 0 |
| Invalid city supplied as a region | HTTP 200, ignored | HTTP 400 |

The ranges show repeated focused local runs. The regression test requires a strict improvement in distinct matching authors, no increase in combined fixture JSON bytes, the same Home post order, zero repeat posts or creators and zero prohibited results among the 15 injected exclusions. A second read must drop a newly hidden author and deleted post. A depleted pool must show an empty state.

## Implementation and trade-offs

- The app sends `compact=1` on global feeds. This skips the duplicate `currentVideo` and `preloadVideos` copies. Older clients still receive their original shape. Home keeps the same posts and pagination.
- Authenticated `GET /search/explore` reads at most 75 recent, 45 popular and 30 explicitly tagged candidates. Public posts require an active, verified, discoverable public author. The query excludes both block directions, the viewer, dismissed authors, private or deleted posts, negative feedback, filtered keywords and unavailable videos. The response carries up to 16 captions, handles, IDs, poster references and rising labels. It contains no playback sources or interaction arrays. If a poster is missing or duplicates the original, the grid renders a text tile and reserves the full-size source for the detail screen.
- Language and region are optional independently of interests. Onboarding can finish with none selected. Settings persist choices only after confirmation and allow resetting to Worldwide and Any language. Matches use curated public hashtag aliases. The app requests no location permission for discovery and makes no inference about the viewer or the creator. Coverage depends on explicit tags. Untagged and sparse regions retain global candidates.
- Each result represents a different creator. Every fourth opportunity, starting with the first, favors an author below the existing cold-start view threshold in the eligible pool, within the same relevance tier. Rising is a limited exposure signal in that pool. It makes no claim about account age or lifetime popularity.
- Explore starts a request only while the tab is visible and the app is foregrounded. Blur, background and account rotation cancel work and discard late replies. Returning to Explore refreshes eligibility and adds one request. Tiles use the image cache and open the existing post detail screen without starting a feed player. Retry and an exhausted pool are distinct states.

## Reproduction and release gate

Run `node -r ts-node/register/transpile-only --test src/tests/discovery.test.ts` from the API with `NODE_ENV=test` and `KRUVIQ_TEST_MONGO_URI` set to a disposable loopback Mongo replica using `?replicaSet=rs0`. The test creates and drops its own random database. Run `node --test scripts/tests/discovery.test.cjs` from mobile. The mobile harness exercises real screen and transport functions with native adapters.

These are local HTTP body sizes before compression. Headers, posters, repeated visits, network loss, device startup, engagement and hide rates require separate measurement. Before broader rollout, compare time to first usable Home, total bytes per session, hide and report rates and distinct new creators seen on low-memory Android across equivalent sessions. Hold expansion on a safety violation, a guardrail regression or insufficient evidence. A fallback client can reuse Home posts while keeping the backward-compatible API.
