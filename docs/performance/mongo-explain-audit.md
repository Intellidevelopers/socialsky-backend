# Mongo explain-plan audit

Date: 2026-10-05

This repo now includes a repeatable explain-plan audit script:

```bash
npm run audit:mongo-explain -- --out docs/performance/mongo-explain-report.json
```

The script reads `DB_URI`, `MONGODB_URI`, or `MONGO_URI`, connects with the native MongoDB driver, and captures `executionStats` summaries for the main feed, notifications, chat, search, profile views, live, and playback-telemetry query shapes.

## Covered query shapes

- For You fresh candidates: public ready posts sorted by `createdAt`.
- For You popular candidates: public ready posts sorted by `views` and `_id`.
- For You interest candidates: hashtag-matched public ready posts sorted by `views` and `_id`.
- Following feed candidates: followed-author posts sorted by `createdAt`.
- Notification inbox cursor page sorted by `createdAt` and `_id`.
- Notification unread page sorted by `createdAt` and `_id`.
- Chat list cursor page sorted by `updatedAt` and `_id`.
- Chat message cursor page sorted by `createdAt` and `_id`.
- Chat unread lookup by chat.
- User prefix search on `searchUsername`.
- Post text search.
- Hashtag prefix search on `tag`.
- Recent-search prefix lookup on `normalizedQuery`.
- Profile views by profile owner sorted by `createdAt`.
- Profile-view owner/viewer throttle lookup.
- Active live list: live streams sorted by `createdAt`.
- Category live list: live streams by category/status sorted by `createdAt`.
- Live host active lookup sorted by `startedAt`.
- Playback telemetry by post sorted by `occurredAt`.
- Playback telemetry by session sorted by `occurredAt`.

## Gate mode

Use this when running against staging or production-like data:

```bash
npm run audit:mongo-explain -- --fail-on-collscan --out docs/performance/mongo-explain-report.json
```

`--fail-on-collscan` exits with code `2` if any audited query’s winning plan contains `COLLSCAN`.

## Current local status

The audit script has been implemented and syntax-checked. It was not executed in this workspace because no live MongoDB connection was started for this turn.

Before validating indexed search against existing staging or production data, run:

```bash
npm run backfill:search-fields
```

That backfills `searchUsername`, `searchFullName`, `searchText`, and `normalizedQuery` for rows created before Phase F.

## Indexes added for this phase

- `{ user: 1, isDeleted: 1, visibility: 1, mediaProcessingStatus: 1, createdAt: -1 }` for followed-author candidate pages.
- `{ hashtags: 1, isDeleted: 1, visibility: 1, mediaProcessingStatus: 1, views: -1, _id: -1 }` for interest-matched ranking candidates sorted by views.
- `{ recipient: 1, createdAt: -1, _id: -1 }` and `{ recipient: 1, isRead: 1, createdAt: -1, _id: -1 }` for notification cursor pages.
- `{ participants: 1, isDeleted: 1, updatedAt: -1, _id: -1 }` and `{ chat: 1, isDeleted: 1, createdAt: -1, _id: -1 }` for chat and message cursor pages.
- `{ searchUsername: 1, _id: 1 }` and `{ searchFullName: 1, _id: 1 }` for user prefix search.
- Text indexes on post/story normalized text plus hashtags for content search.
- Prefix/search indexes for hashtags and recent searches.
- `{ profileOwner: 1, createdAt: -1, _id: -1 }` for profile viewer pages.
- `{ host: 1, status: 1, startedAt: -1, _id: -1 }` for active live lookup by host.

These indexes still need to be verified with `npm run audit:mongo-explain -- --fail-on-collscan` against staging or production-like data.
