# SocialSky Post/Reels Frontend Integration Guide

This guide explains how the frontend should create posts, upload media, consume feeds, and play reels using the CDN-first backend implementation.

## Core Rule

Do not request video bytes from the Node.js API.

The API returns metadata only. Video playback must use the `playbackUrl` or `mediaUrl` returned by the API, which should point to Cloudflare CDN/R2 public media.

Expected playback shape:

```text
Mobile app -> Cloudflare CDN edge -> R2 object storage
```

Not:

```text
Mobile app -> Node API -> video file
```

## Required Backend Environment Variables

Add these to the backend `.env`.

```env
# Redis
REDIS_URI=redis://localhost:6379
FEED_CACHE_TTL_SECONDS=120
METADATA_CACHE_TTL_SECONDS=300

# Cloudflare R2 / S3-compatible storage
R2_ACCOUNT_ID=
R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=

# CDN public URL
CDN_BASE_URL=https://cdn.yourdomain.com
R2_PUBLIC_CDN_URL=https://cdn.yourdomain.com

# Signed upload URLs
SIGNED_UPLOAD_EXPIRES_SECONDS=900

# CDN cache behavior
CDN_ASSET_CACHE_CONTROL=public,max-age=31536000,immutable
CDN_PLAYLIST_CACHE_CONTROL=public,max-age=60,stale-while-revalidate=300

# Queue names
VIDEO_PROCESSING_QUEUE=video-processing
THUMBNAIL_GENERATION_QUEUE=thumbnail-generation
ANALYTICS_PROCESSING_QUEUE=analytics-processing
NOTIFICATION_PROCESSING_QUEUE=notification-processing
FEED_REFRESH_QUEUE=feed-refresh

# Workers run with the app by default.
# Set false only when you intentionally run API-only replicas.
ENABLE_QUEUE_WORKERS=true
```

Existing required app variables still apply:

```env
NODE_ENV=production
PORT=8080
DB_URI=
JWT_SECRET=
JWT_REFRESH_SECRET=
FRONTEND_URL=
SOCKET_CORS_ORIGIN=
```

## External Keys To Obtain

### Cloudflare R2

Obtain:

- `R2_ACCOUNT_ID`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_BUCKET`
- R2 endpoint: `https://<account-id>.r2.cloudflarestorage.com`

Create these in Cloudflare:

- One R2 bucket for post/reel media
- One R2 API token/access key with object read/write permissions
- CORS rules allowing your frontend app to upload with signed URLs

Recommended R2 CORS example:

```json
[
  {
    "AllowedOrigins": ["https://your-frontend-domain.com"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

### Cloudflare CDN

Obtain/configure:

- A custom CDN hostname, for example `cdn.yourdomain.com`
- DNS route from `cdn.yourdomain.com` to the R2 bucket/custom domain
- Cache rules for HLS segments, playlists, thumbnails, and image assets

Recommended cache behavior:

- `.ts` HLS segments: cache long-term, immutable
- `.webp` thumbnails: cache long-term, immutable
- `.m3u8` playlists: short TTL with stale-while-revalidate

### Redis

Obtain:

- Redis host URL for `REDIS_URI`

Redis is used for:

- Feed caching
- Metadata caching
- View de-duplication
- View aggregation counters
- BullMQ queue storage

### FFmpeg

Install FFmpeg on any worker host that processes videos.

The worker uses FFmpeg to generate:

- `master.m3u8`
- `1080p.m3u8`
- `720p.m3u8`
- `480p.m3u8`
- `360p.m3u8`
- 2-second `.ts` segments
- `small.webp`
- `medium.webp`
- `large.webp`

## Frontend Auth

All post endpoints require JWT auth.

Send:

```http
Authorization: Bearer <access_token>
```

## Feed Endpoints

### Personal Feed

```http
GET /api/v1/posts?cursor=0&limit=20
```

For reels only:

```http
GET /api/v1/posts?cursor=0&limit=20&reelsOnly=true
```

Frontend usage:

- Fetch `limit=20` or higher for preloading.
- Treat `cursor` as an offset.
- Next request should use `cursor + limit`.
- Preload the current reel, next reel, and next + 1 reel from returned metadata.

### Global Feeds

```http
GET /api/v1/posts/global/trending?cursor=0&limit=20
GET /api/v1/posts/global/recommended?cursor=0&limit=20
GET /api/v1/posts/global/new?cursor=0&limit=20
```

Use these for Reels-style screens where the app needs fast cached discovery feeds.

## Feed Response Shape

```json
{
  "status": "success",
  "message": "Feed retrieved",
  "data": {
    "data": [
      {
        "_id": "post_id",
        "text": "Caption",
        "mediaType": "video",
        "mediaUrl": "https://cdn.yourdomain.com/posts/reels/post_id/hls/master.m3u8",
        "playbackUrl": "https://cdn.yourdomain.com/posts/reels/post_id/hls/master.m3u8",
        "mediaThumbnail": "https://cdn.yourdomain.com/posts/reels/post_id/hls/large.webp",
        "mediaProcessingStatus": "ready",
        "mediaVariants": [
          {
            "resolution": "720p",
            "bandwidth": 2800000,
            "url": "https://cdn.yourdomain.com/posts/reels/post_id/hls/720p.m3u8"
          }
        ],
        "thumbnails": {
          "small": "https://cdn.yourdomain.com/posts/reels/post_id/hls/small.webp",
          "medium": "https://cdn.yourdomain.com/posts/reels/post_id/hls/medium.webp",
          "large": "https://cdn.yourdomain.com/posts/reels/post_id/hls/large.webp"
        },
        "isReel": true,
        "likesCount": 10,
        "commentsCount": 2,
        "viewsCount": 50,
        "isLiked": false,
        "isBookmarked": false
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total": 200,
      "totalPages": 10,
      "hasNextPage": true,
      "hasPrevPage": false
    }
  }
}
```

## Playback Rules

Use this priority:

1. If `playbackUrl` exists, play `playbackUrl`.
2. Else if `mediaUrl` exists and `mediaType === "video"`, play `mediaUrl`.
3. If `mediaProcessingStatus` is `queued` or `processing`, show thumbnail/loading state and poll/fetch the post again later.
4. If `mediaProcessingStatus` is `failed`, show an upload processing failed state.

For React Native/Expo, use a video player that supports HLS `.m3u8`.

## Creating Posts With Multipart Upload

Existing endpoint:

```http
POST /api/v1/posts
Content-Type: multipart/form-data
```

Fields:

```text
text=Caption
mediaType=video
isReel=true
visibility=public
allowComments=true
files=<video file>
```

Response:

```json
{
  "status": "success",
  "message": "Post created",
  "data": {
    "post": {
      "_id": "post_id",
      "mediaProcessingStatus": "queued",
      "mediaUrl": "https://cdn.yourdomain.com/uploads/user/videos/source.mp4",
      "playbackUrl": null
    }
  }
}
```

Frontend behavior:

- Do not assume video is immediately ready.
- If `mediaProcessingStatus` is `queued` or `processing`, show upload completed but processing state.
- Re-fetch the post/feed until `mediaProcessingStatus === "ready"`.
- Once ready, use `playbackUrl`.

## Creating Signed Upload URLs

Endpoint:

```http
POST /api/v1/posts/uploads/signed-url
Content-Type: application/json
```

Body:

```json
{
  "fileName": "reel.mp4",
  "contentType": "video/mp4",
  "mediaType": "video"
}
```

Response:

```json
{
  "status": "success",
  "message": "Signed upload URL created",
  "data": {
    "upload": {
      "key": "uploads/user_id/videos/file_id.mp4",
      "uploadUrl": "https://signed-r2-url",
      "publicUrl": "https://cdn.yourdomain.com/uploads/user_id/videos/file_id.mp4",
      "expiresIn": 900
    },
    "cacheControl": "public,max-age=31536000,immutable"
  }
}
```

Then upload the file directly to R2:

```http
PUT <uploadUrl>
Content-Type: video/mp4
Body: raw video bytes
```

Important:

- The frontend must use the exact `Content-Type` used when requesting the signed URL.
- The signed URL expires after `expiresIn` seconds.
- This avoids sending large video files through the Node API.

Current backend note:

- The signed upload endpoint creates direct upload URLs.
- A final "create post from uploaded object key" endpoint can be added next if you want a fully direct-upload-only post creation flow.
- Today, the existing multipart create endpoint already creates posts and queues HLS processing.

## View Tracking

Endpoint:

```http
POST /api/v1/posts/:id/view
```

The backend de-duplicates views in Redis and batches MongoDB updates through BullMQ.

Frontend behavior:

- Call this when playback actually starts or after a short watch threshold.
- Do not call repeatedly while the same reel is looping.

Recommended threshold:

- Call after first frame starts, or after 1-2 seconds of watch time.

## Comments And Engagement

Existing endpoints are unchanged:

```http
POST /api/v1/posts/:id/like
DELETE /api/v1/posts/:id/like
POST /api/v1/posts/:id/bookmark
DELETE /api/v1/posts/:id/bookmark
POST /api/v1/posts/:id/comments
POST /api/v1/posts/:id/comments/:cId
```

## Frontend Preloading Strategy

For reels:

1. Fetch `GET /api/v1/posts/global/trending?cursor=0&limit=20`.
2. Render item 0.
3. Preload item 1 and item 2 using their `playbackUrl`.
4. When the user reaches index 15, fetch next page with `cursor=20&limit=20`.
5. Keep already watched playlist URLs in memory cache where possible.

Only preload metadata and HLS playlists/nearby segments. Do not download all videos in the feed.

## Production Deployment Shape

Recommended services:

```text
api-service
  Runs Express API
  ENABLE_QUEUE_WORKERS=true for single-process deployments
  ENABLE_QUEUE_WORKERS=false only when separate workers are already running

worker-service
  Runs API codebase with workers enabled
  ENABLE_QUEUE_WORKERS=true
  Requires FFmpeg installed

redis
  Queue + cache + analytics counters

mongodb
  Metadata and business records

cloudflare-r2
  Source video, HLS playlists, segments, thumbnails

cloudflare-cdn
  Public playback edge cache
```

## Backend Variables Checklist

Before production launch, confirm:

- `DB_URI` points to production MongoDB.
- `REDIS_URI` points to production Redis.
- `JWT_SECRET` and `JWT_REFRESH_SECRET` are strong random secrets.
- `R2_BUCKET` exists.
- `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` can write objects.
- `CDN_BASE_URL` serves files from the R2 bucket.
- Worker host has FFmpeg installed.
- `ENABLE_QUEUE_WORKERS` is unset or `true` when this process should run workers.
- `ENABLE_QUEUE_WORKERS=false` only for API-only replicas when another process is running workers.
- Cloudflare cache rules are active for `.ts`, `.m3u8`, `.webp`, and static image assets.

## Mobile Client Checklist

- Use JWT on all API requests.
- Use `cursor` and `limit` for feed pagination.
- Use `playbackUrl` for video playback.
- Use `mediaThumbnail` or `thumbnails.large` before playback starts.
- Handle `queued`, `processing`, `ready`, and `failed`.
- Call view endpoint after playback begins.
- Do not stream video through API routes.
- Do not block the upload UI waiting for HLS processing to finish.
