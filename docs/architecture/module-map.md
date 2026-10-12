# SocialSky module map

Date: 2026-10-05

## Current backend modules

| Module | Owns | External dependencies |
| --- | --- | --- |
| `auth` | registration, login, OTP, profile, public profile, profile viewers, logout, push tokens | users collection, OTP service, token blacklist, profile views, email |
| `posts` | posts, media fields, likes/bookmarks/comments/replies, post views, reports | ranking, notifications, mentions, hashtags, sounds, storage, queues |
| `ranking` | For You, Following, recommendations, candidate scoring, diversity | posts, follows, users, cache |
| `follow` | follower/following relations and stats | users, notifications |
| `profile-view` | profile view records and notification trigger | notifications |
| `livestream` | stream records, LiveKit tokens, live counters, live moderation entry points | LiveKit, sockets, wallets, gifts, live chat, queues |
| `live-chat` | persisted live comments | livestream |
| `live-moderation` | bans, mutes, blocked words | livestream |
| `live-analytics` | live session analytics | livestream |
| `chat` | direct chats, messages, reactions, online presence | users, sockets, push notifications |
| `notifications` | activity records and unread counts | sockets, push queue |
| `search` | search results, suggestions, recent searches | users, posts, stories, hashtags, follows |
| `hashtags` | hashtag search/feed/follow/trending | posts, ranking, cache, worker |
| `story` | stories, seen state, archive, story notifications | storage, users, notifications |
| `share` | suggested chats, share-to-chat, generated links | chat, notifications, posts |
| `sounds` | sound search, trending, usage counts | posts/media |
| `wallet` / `gifts` | live coin balances and gift catalog | live gift transaction flow |
| `ads` | advertisers, campaigns, creatives, delivery, analytics, wallet | posts/media uploads, ads wallet |
| settings modules | privacy/safety, device management, watch history, content prefs, notifications settings, password security | auth/users |

## Shared infrastructure

| Shared area | Owns |
| --- | --- |
| `shared/errors` | application errors and error codes |
| `shared/responses` | response envelopes and response helpers |
| `shared/middleware` | request context, response compatibility, auth, validation, rate limit, error handling |
| `shared/queues` | Compatibility producers that create MongoDB job documents |
| `shared/workers` | MongoDB worker manager wrappers for video, views, live analytics, cleanup, hashtags, push |
| `shared/services` | cache, storage, HLS, LiveKit, OTP, blacklist, email, push, sockets |

## Boundary rules

- Controllers should only parse HTTP input, call services, and send responses.
- Services should own business rules.
- Repositories should own database queries for their module.
- Modules should not mutate another module's collections directly unless an explicit repository/service method exists.
- New API responses should use `shared/responses/api-response.ts`; old responses are envelope-compatible during migration.
