# Kruviq (SocialSky) Frontend Developer API Guide

Welcome to the **Kruviq Backend API**. This document is designed specifically for frontend engineers (React Native, Flutter, iOS, Android, and Web) integrating with the Kruviq backend services.

---

## 1. Quick Start & Postman Collection Setup

### Importing the Collection
1. Open Postman.
2. Click **Import** and select [`SocialSky.postman_collection.json`](file:///c:/dev/socialsky-backend/SocialSky.postman_collection.json).
3. The collection is completely **testable and self-contained**.
   - Executing `Auth > Login` or `Auth > Verify OTP` automatically captures and saves your `authToken` into collection and environment variables.
   - All subsequent authenticated requests automatically pass `Bearer {{authToken}}`.
   - Creating a post (`Posts > Create Post (Multipart)`) automatically extracts and sets `{{postId}}`.

### Standard Collection Variables
| Variable | Default Value | Description |
| :--- | :--- | :--- |
| `baseUrl` | `http://localhost:8080` | Backend API root (port `8080` by default) |
| `authToken` | *(auto-populated on login)* | JWT access token |
| `testEmail` | `tester@socialsky.app` | Default test user email |
| `testPassword`| `Password@123` | Default test user password |
| `postId` | *(auto-populated)* | Working post ID for comments, likes, views |
| `soundId` | *(string)* | Audio track ID for video sound syncing |
| `chatId` | *(string)* | Active direct message thread ID |
| `userId` | *(string)* | Target creator/user ID |

---

## 2. Global Response Contract & Conventions

All endpoints return a predictable JSON payload:

### Success Response
```json
{
  "status": "success",
  "message": "Optional human-readable description",
  "data": { ... }
}
```

### Error Response
```json
{
  "status": "error",
  "statusCode": 400,
  "message": "Specific validation error or reason"
}
```

### Authentication Header
Every protected endpoint requires an Authorization header:
```http
Authorization: Bearer <jwt_token>
```

---

## 3. Core Architecture: TikTok-Style Home Feed & Publishing Flow

Kruviq is a **reels-first platform**. There is **no separate Instagram-style feed versus reels publishing model**. Every published video or image enters the Home content stream.

### Home Feeds
```
API Base: /api/v1/ranking
```

| Method | Endpoint | Query Parameters | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/ranking/for-you` | `limit` (default 10, max 50), `page`, `cursor` | Personalized algorithmic feed using candidate generation, watch velocity, sound affinity, and author diversity. |
| `GET` | `/ranking/following`| `limit` (default 10), `page` | Ranked stream of content published exclusively by creators you follow. |
| `GET` | `/ranking/recommendations/creators` | `limit` (default 10) | Recommended creator accounts to follow. |
| `GET` | `/ranking/recommendations/content/:postId` | `limit` (default 10) | Related content based on sound, hashtags, and topic affinity. |

> [!TIP]
> The `/ranking/for-you` and `/ranking/following` endpoints are also aliased to `/videos/ranking/for-you` and `/posts/ranking/for-you`.

---

## 4. Video & Content Publishing Pipeline

Content creation supports two upload mechanisms:

### Approach A: Direct Multipart Upload (Single or Multi-asset)
- **Endpoint**: `POST /api/v1/posts`
- **Content-Type**: `multipart/form-data`
- **Form Fields**:
  - `files`: File payload (video `.mp4` or image).
  - `text`: Post caption with hashtags and mentions (e.g. `Fun dance #kruviq @alex`).
  - `mediaType`: `'video'` | `'image'` | `'text'`
  - `isReel`: `true` (default for vertical video)
  - `soundId`: *(optional)* ObjectId of audio from the Sound catalog.
  - `audioSettings`: *(optional JSON)* `{"originalAudio": true, "soundVolume": 0.8, "voiceVolume": 1.0}`
  - `textOverlays`: *(optional JSON array)* Visual text overlays on the video:
    ```json
    [
      { "text": "Wait for the drop!", "x": 0.5, "y": 0.2, "fontSize": 24, "fontFamily": "Bold", "color": "#FFFFFF", "startTime": 0, "endTime": 5 }
    ]
    ```
  - `visibility`: `'public'` | `'friends'` | `'private'`
  - `allowComments`: `true` | `false`

### Approach B: Direct Pre-Signed Upload (Recommended for Large 4K Videos)
To eliminate upload buffering through the Node server, request a pre-signed Cloudflare R2 / Cloudinary upload URL:
1. `POST /api/v1/posts/uploads/signed-url`
   ```json
   {
     "fileName": "clip_2026.mp4",
     "contentType": "video/mp4",
     "mediaType": "video"
   }
   ```
2. Upload the raw binary directly to the returned `uploadUrl`.
3. Call `POST /api/v1/posts` with `mediaUrl` set to the uploaded URL.

---

## 5. Sound & Music Catalog

```
API Base: /api/v1/sounds
```

| Method | Endpoint | Query Parameters | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/sounds` | `q` (string), `category`, `limit` | Search song library by title or artist. |
| `GET` | `/sounds/trending` | `limit` (default 15) | Top trending sounds across videos. |
| `GET` | `/sounds/:id` | — | Full metadata, preview audio stream URL, waveform, and duration. |

---

## 6. Watch History & View Tracking Metrics

To power the ranking engine's watch-time calculations and view counters:

### 1. Simple View Increment
- `POST /api/v1/posts/:id/view`: Lightweight view increment (deduplicated per user per 24 hours).

### 2. High-Precision Watch Metrics (Crucial for Video Ranking)
- `POST /api/v1/settings/watch-history`
  ```json
  {
    "postId": "65b4c1...",
    "progress": 0.95,
    "watchedSeconds": 28,
    "completed": true
  }
  ```
  - `progress`: Fraction watched `(0.0 - 1.0)`
  - `watchedSeconds`: Real seconds the user watched (accumulates to post's `totalWatchTimeSeconds`)
  - `completed`: Set to `true` if video was watched through to the end (increments `completedViews`)

---

## 7. Authentication & Profile Endpoints

```
API Base: /api/v1/auth
```

| Method | Endpoint | Body / Query | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/auth/register` | `{ email, password }` | Initial registration. Sends 6-digit OTP email. |
| `POST` | `/auth/verify-otp` | `{ email, otp }` | Verifies code and returns JWT `token` + user object. |
| `POST` | `/auth/resend-otp` | `{ email }` | Re-sends registration OTP code. |
| `POST` | `/auth/login` | `{ email, password }` | Authenticates user; returns JWT `token`. |
| `POST` | `/auth/forgot-password` | `{ email }` | Sends password reset OTP. |
| `POST` | `/auth/verify-password-otp` | `{ email, otp }` | Verifies password reset OTP. |
| `POST` | `/auth/reset-password` | `{ email, otp, password }` | Sets new password. |
| `GET` | `/auth/check-username?username=xyz`| `username` query | Checks username availability before submission. |
| `GET` | `/auth/me` | — | Current user full profile, stats, and settings. |
| `PATCH`| `/auth/profile` | `multipart/form-data` | Updates bio, location, links, `profilePhoto`, `coverImage`. |
| `GET` | `/auth/public-profile/:userId` | `?anonymous=false` | View creator public profile by MongoDB ID. |
| `GET` | `/auth/public-profile/username/:username` | `?anonymous=false` | View creator public profile by handle. |
| `GET` | `/auth/viewers` | — | Users who viewed profile recently. |
| `POST` | `/auth/push-token` | `{ pushToken }` | Registers Expo push notification token. |
| `POST` | `/auth/logout` | — | Invalidates session and revokes JWT. |

---

## 8. Social Actions & Engagement

### Posts & Comments (`/api/v1/posts`)
- `POST /posts/:id/like` & `DELETE /posts/:id/like`: Like / Unlike post.
- `POST /posts/:id/bookmark` & `DELETE /posts/:id/bookmark`: Bookmark / Unbookmark.
- `POST /posts/:id/not-interested`: Flags video to suppress author/topic from ranking.
- `GET /posts/:id/comments/allowed`: Returns boolean `{ isCommentAllowed: true }`.
- `POST /posts/:id/comments`: Add comment `{ "text": "Awesome video!" }`.
- `POST /posts/:id/comments/:cId`: Reply to comment `{ "text": "@user agreed", "replyId": "..." }`.
- `DELETE /posts/:id/comments/:cId`: Delete comment (or query `?rId=...` to delete reply).
- `POST /posts/:id/comments/:cId/like`: Like comment.
- `POST /posts/:id/comments/:cId/replies/:rId/like`: Like reply.

### Follow System (`/api/v1/follows`)
- `POST /follows/:userId`: Follow creator.
- `DELETE /follows/:userId`: Unfollow creator.
- `GET /follows/stats` & `GET /follows/stats/:userId`: Follower & following counts.
- `GET /follows/followers/me` & `GET /follows/following/me`: Current user lists with pagination.
- `GET /follows/:userId/followers` & `GET /follows/:userId/following`: Public user lists.

---

## 9. Stories (`/api/v1/stories`)

- `POST /stories`: Create 24-hour ephemeral story (`multipart/form-data`).
- `GET /stories`: Active stories from followed creators grouped by user.
- `GET /stories/archived`: Expired stories in user personal archive.
- `POST /stories/:storyId/seen`: Marks story slide as viewed.
- `POST /stories/:storyId/archive` & `POST /stories/:storyId/unarchive`: Archive toggles.
- `POST /stories/notifications/:creatorId`: Toggle push alerts when creator posts stories.
- `GET /stories/user/:userId/check`: Quick check if user has active unviewed stories.

---

## 10. Search & Discovery

```
API Base: /api/v1/search
```

- `GET /search?q=dance&limit=10`: Universal search returning posts, creators, hashtags, and sounds.
- `GET /search/autocomplete?q=dan&limit=8`: Lightweight autocomplete for search bars.
- `GET /search/trending`: Top platform-wide search keywords.
- `GET /search/recent`: User's search history.
- `DELETE /search/recent`: Clear search history.

### Hashtags (`/api/v1/hashtags`)
- `GET /hashtags/trending`: Trending hashtags with velocity scores.
- `GET /hashtags/search?q=dance`: Search hashtags.
- `GET /hashtags/:tag/feed`: Ranked posts containing hashtag.
- `POST /hashtags/:tag/follow` & `DELETE /hashtags/:tag/follow`: Follow / unfollow hashtag.

### Mentions (`/api/v1/mentions`)
- `GET /mentions/autocomplete?q=alex&limit=10`: Quick user mentions autocomplete during typing.

---

## 11. Real-Time Chat & Messaging

```
API Base: /api/v1/chat
```

- `GET /chat`: List user conversations with last message, unread badges, and participants.
- `GET /chat/recipient/:userId`: Get or create conversation with a specific user.
- `GET /chat/:chatId/messages?limit=20&cursor=...`: Paginated messages in thread.
- `POST /chat/messages`: Send text or media message (`multipart/form-data` with `recipientId` or `chatId`).
- `PATCH /chat/messages/:messageId`: Edit message text.
- `DELETE /chat/messages/:messageId`: Delete message for everyone.
- `DELETE /chat/messages/:messageId/me`: Delete message for current user only.
- `POST /chat/messages/:messageId/react`: Add emoji reaction `{ "emoji": "🔥" }`.
- `POST /chat/messages/:messageId/seen` & `POST /chat/:chatId/seen`: Read receipt triggers.
- `GET /chat/online-users?limit=50`: Online presence list with pagination bounds.

---

## 12. Livestream (`/api/v1/live`)

- `GET /live`: Active live broadcasts.
- `POST /live/start`: Start broadcast `{ "title": "Late night Q&A" }` — returns WebRTC / RTMP credentials.
- `POST /live/:id/join` & `POST /live/:id/leave`: Viewer lifecycle management.
- `POST /live/:id/end`: Host ends broadcast.
- `GET /live/:id/comments` & `POST /live/:id/comments`: Live comments.
- `POST /live/:id/like`: Tap to like stream (realtime heart animation).
- `POST /live/:id/gifts`: Send virtual gift `{ "giftId": "...", "quantity": 1 }`.
- `GET /live/:id/leaderboard`: Top coin contributors.
- `POST /live/:id/moderation`: Mute or kick disruptive viewer.

---

## 13. Settings & Privacy

### Privacy & Safety (`/api/v1/settings`)
- `GET /settings/privacy` & `PATCH /settings/privacy`: Toggle private account, profile viewer logs, etc.
- `GET /settings/blocked-users`: Block list.
- `POST /settings/block-user` & `POST /settings/unblock-user`: Block / Unblock user.
- `GET /settings/muted-words`, `POST /settings/mute-word`, `POST /settings/unmute-word`: Comment filter list.

### Notifications Preferences (`/api/v1/settings`)
- `GET /settings/notifications-settings`: Push toggles.
- `PATCH /settings/notifications-settings`: Update settings (likes, comments, DMs, livestreams).

### Content Preferences (`/api/v1/settings`)
- `GET /settings/content-preferences`: Sensitive content filters, stem feed, and keyword filters.
- `POST /settings/content-preferences/filter-keywords`: Filter out specific hashtags or topics.

### Device Management (`/api/v1/settings`)
- `GET /settings/devices`: Logged-in devices with IP, OS, and last active time.
- `DELETE /settings/devices/:deviceId`: Terminate session on a specific device.
- `POST /settings/devices/logout-all`: Revoke all other device tokens.

### Password & 2FA (`/api/v1/security`)
- `POST /security/change-password`: Update account password.
- `POST /security/2fa/app/setup`: Generates authenticator app QR code and secret.
- `POST /security/2fa/app/enable`: Verify 6-digit TOTP code to activate.
- `POST /security/2fa/email/send-code` & `POST /security/2fa/email/enable`: Email-based 2FA.
- `POST /security/2fa/disable`: Turn off 2FA.

---

## 14. Ads Engine & Sponsored Content

```
API Base: /api/v1/ads
```

- `GET /ads/delivery/feed`: Injects sponsored video into home feed interval.
- `GET /ads/delivery/reel`: Injects sponsored full-screen video reel.
- `POST /ads/analytics/events`: Track impressions, video 2s views, 6s views, clicks, and conversions:
  ```json
  {
    "creativeId": "65...",
    "campaignId": "65...",
    "adGroupId": "65...",
    "eventType": "impression", // or 'view_2s', 'view_6s', 'click', 'conversion'
    "placement": "feed"
  }
  ```
- **Advertiser Portal**: `/ads/advertisers`, `/ads/campaigns`, `/ads/wallet` (funding & analytics).
- **Admin Moderation**: `/ads/admin/moderation` (campaign and creative approvals).
