# SocialSky Backend

A scalable backend for SocialSky, a social media platform with real-time features, video streaming, and more. Built with Node.js, Express, and TypeScript.

## Tech Stack

- **Framework**: Express.js
- **Language**: TypeScript
- **Database**: MongoDB with Mongoose ODM
- **Caching / ephemeral state**: MongoDB TTL collections plus process-local hot caches
- **Real-time**: Socket.io
- **Task Queue**: MongoDB jobs with Change Stream wakeups and atomic claiming
- **Storage**: Cloudflare R2 (with Cloudinary fallback)
- **Video Processing**: FFmpeg with fluent-ffmpeg
- **Media Delivery**: HLS adaptive bitrate streaming
- **Security**: Bcrypt, JWT, Helmet
- **Logging**: Winston
- **Validation**: Zod, express-validator

## Key Features

- User authentication & authorization (JWT)
- Two-factor authentication (2FA)
- Post creation (text, images, videos)
- Video processing with HLS adaptive streaming
- Real-time messaging and notifications
- Live streaming integration (LiveKit)
- Feed generation with caching
- Trending hashtags and analytics
- Background job processing
- Email notifications

## Prerequisites

- Node.js 20+
- MongoDB
- FFmpeg and FFprobe
- Cloudflare R2 account (or Cloudinary as fallback)
- (Optional) LiveKit for live streaming

## Installation

```bash
# Clone the repository
git clone <repository-url>
cd socialsky-backend

# Install dependencies
npm install

# Build the project
npm run build
```

## Environment Variables

Create a `.env` file in the root directory and configure the following:

```env
# Server Config
PORT=8080
NODE_ENV=development
FRONTEND_URL=https://socialskyapp.vercel.app
LOG_LEVEL=info

# Database
DB_URI=mongodb://localhost:27017/socialsky

# JWT
JWT_SECRET=your-super-secret-jwt-key
JWT_EXPIRES_IN=7d
JWT_REFRESH_SECRET=your-refresh-token-secret
JWT_REFRESH_EXPIRES_IN=30d

# Cloudinary
CLOUDINARY_CLOUD_NAME=your-cloud-name
CLOUDINARY_API_KEY=your-api-key
CLOUDINARY_API_SECRET=your-api-secret

# Cloudflare R2
R2_ACCOUNT_ID=your-account-id
R2_ENDPOINT=https://your-account-id.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=your-access-key
R2_SECRET_ACCESS_KEY=your-secret-key
R2_BUCKET=your-bucket-name
R2_PUBLIC_CDN_URL=https://cdn.yourdomain.com

# CDN
CDN_BASE_URL=https://cdn.yourdomain.com
CDN_ASSET_CACHE_CONTROL=public,max-age=31536000,immutable
CDN_PLAYLIST_CACHE_CONTROL=public,max-age=60,stale-while-revalidate=300

# HLS Video Processing
HLS_RENDITIONS=source,1080p,720p,480p,360p,240p
HLS_FFMPEG_PRESET=veryfast
HLS_FFMPEG_CRF=18
HLS_SEGMENT_SECONDS=4
FFMPEG_PATH=/usr/bin/ffmpeg
FFPROBE_PATH=/usr/bin/ffprobe

# Queue Workers
ENABLE_QUEUE_WORKERS=true

# Email
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=465
EMAIL_USER=your-email@gmail.com
EMAIL_PASS=your-password
EMAIL_FROM=noreply@yourdomain.com

# OpenAI (Optional)
OPENAI_API_KEY=your-openai-key

# Socket.io
SOCKET_CORS_ORIGIN=http://localhost:3000

# LiveKit (Optional)
LIVEKIT_URL=wss://your-livekit-server
LIVEKIT_API_KEY=your-livekit-api-key
LIVEKIT_API_SECRET=your-livekit-api-secret
```

## Running the App

```bash
# Development mode
npm run dev

# Production mode
npm start
```

## Production processes

Run the API and worker as managed long-running processes. The worker is not a one-time command; it must stay running and be restarted by your process manager whenever the server restarts.

With Docker Compose, both services are already defined:

```bash
docker compose up -d app worker
```

With PM2:
 
```bash
npm run build
pm2 start ecosystem.config.cjs
pm2 save
```

The API accepts requests and creates MongoDB job records. The worker claims and processes those jobs with MongoDB locks, so multiple worker processes can run safely.

## Project Structure

```
src/
├── config/
│   ├── cloudinary.ts
│   ├── database.ts
│   ├── env.ts
│   └── socket.ts
├── modules/
│   ├── ads/
│   ├── auth/
│   ├── chat/
│   ├── content-preferences/
│   ├── device-management/
│   ├── follow/
│   ├── gifts/
│   ├── hashtags/
│   ├── live-analytics/
│   ├── live-chat/
│   ├── live-moderation/
│   ├── livestream/
│   ├── mentions/
│   ├── notifications/
│   ├── notifications-settings/
│   ├── password-security/
│   ├── posts/
│   ├── privacy-safety/
│   ├── profile-view/
│   ├── reports/
│   ├── search/
│   ├── share/
│   ├── story/
│   └── wallet/
├── routes/
├── shared/
│   ├── logger/
│   ├── middleware/
│   ├── queues/
│   ├── services/
│   ├── utils/
│   └── workers/
├── app.ts
└── server.ts
```

## API Endpoints

All endpoints are prefixed with `/api/v1`.

## Health Check

```
GET /health
```

## License

ISC
