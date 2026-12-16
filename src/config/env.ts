import dotenv from 'dotenv';
import path from 'path';

import { signingKeys } from './signing-keys';

if (process.env.NODE_ENV !== 'test') {
  dotenv.config({ path: path.join(__dirname, '../../.env'), quiet: true });
}

const { secret, refreshSecret } = signingKeys(process.env);

export const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parseInt(process.env.PORT || '8080', 10),
  // Bind explicitly to every IPv4 interface for physical-device development.
  // Production deployments can still provide a more restrictive HOST.
  HOST: process.env.HOST || '0.0.0.0',
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:3000',

  DB_URI: process.env.DB_URI || '',
  FEED_CACHE_TTL_SECONDS: parseInt(process.env.FEED_CACHE_TTL_SECONDS || '120', 10),
  METADATA_CACHE_TTL_SECONDS: parseInt(process.env.METADATA_CACHE_TTL_SECONDS || '300', 10),

  JWT: {
    SECRET: secret,
    EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
    REFRESH_SECRET: refreshSecret,
    REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN || '30d',
  },

  SMTP: {
    HOST: process.env.EMAIL_HOST || 'smtp.gmail.com',
    PORT: parseInt(process.env.EMAIL_PORT || '465', 10),
    USER: process.env.EMAIL_USER || '',
    PASS: process.env.EMAIL_PASS || '',
    FROM: process.env.EMAIL_FROM || 'devteamjtech@gmail.com',
  },

  CLOUDINARY: {
    CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME || '',
    API_KEY: process.env.CLOUDINARY_API_KEY || '',
    API_SECRET: process.env.CLOUDINARY_API_SECRET || '',
  },

  RESUMABLE_UPLOADS: process.env.ENABLE_RESUMABLE_UPLOADS === 'true',
  R2: {
    ACCOUNT_ID: process.env.R2_ACCOUNT_ID || '',
    ENDPOINT: process.env.R2_ENDPOINT || '',
    ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID || '',
    SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY || '',
    BUCKET: process.env.R2_BUCKET || '',
    PUBLIC_CDN_URL: (process.env.R2_PUBLIC_CDN_URL || process.env.CDN_BASE_URL || '').replace(/\/$/, ''),
    SIGNED_UPLOAD_EXPIRES_SECONDS: parseInt(process.env.SIGNED_UPLOAD_EXPIRES_SECONDS || '900', 10),
  },

  CDN: {
    BASE_URL: (process.env.CDN_BASE_URL || process.env.R2_PUBLIC_CDN_URL || '').replace(/\/$/, ''),
    ASSET_CACHE_CONTROL: process.env.CDN_ASSET_CACHE_CONTROL || 'public,max-age=31536000,immutable',
    PLAYLIST_CACHE_CONTROL: process.env.CDN_PLAYLIST_CACHE_CONTROL || 'public,max-age=60,stale-while-revalidate=300',
  },

  HLS: {
    DELIVERY_PROFILE: process.env.HLS_DELIVERY_PROFILE === 'trial' ? 'trial' : 'standard',
    PUBLIC_EDGE_CACHE: process.env.HLS_PUBLIC_EDGE_CACHE === 'true',
    RENDITIONS: (process.env.HLS_RENDITIONS || 'source,720p,480p')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    FFMPEG_PRESET: process.env.HLS_FFMPEG_PRESET || 'veryfast',
    FFMPEG_CRF: parseInt(process.env.HLS_FFMPEG_CRF || '23', 10),
    SEGMENT_SECONDS: parseInt(process.env.HLS_SEGMENT_SECONDS || '4', 10),
    FFMPEG_PATH: process.env.FFMPEG_PATH || '',
    FFPROBE_PATH: process.env.FFPROBE_PATH || '',
  },

  QUEUES: {
    ENABLE_WORKERS: (process.env.ENABLE_JOB_WORKERS ?? process.env.ENABLE_QUEUE_WORKERS) === 'true',
    VIDEO_PROCESSING: process.env.VIDEO_PROCESSING_QUEUE || 'video-processing',
    THUMBNAIL_GENERATION: process.env.THUMBNAIL_GENERATION_QUEUE || 'thumbnail-generation',
    ANALYTICS_PROCESSING: process.env.ANALYTICS_PROCESSING_QUEUE || 'analytics-processing',
    NOTIFICATION_PROCESSING: process.env.NOTIFICATION_PROCESSING_QUEUE || 'notification-processing',
    FEED_REFRESH: process.env.FEED_REFRESH_QUEUE || 'feed-refresh',
    LIVE_ANALYTICS: process.env.LIVE_ANALYTICS_QUEUE || 'live-analytics',
    LIVE_CLEANUP: process.env.LIVE_CLEANUP_QUEUE || 'live-cleanup',
    TRENDING_HASHTAGS: process.env.TRENDING_HASHTAGS_QUEUE || 'trending-hashtags',
  },

  JOBS: {
    SYSTEM: process.env.JOB_SYSTEM || 'mongodb',
    CONCURRENCY: parseInt(process.env.JOB_CONCURRENCY || '10', 10),
    MEDIA_CONCURRENCY: parseInt(process.env.JOB_MEDIA_CONCURRENCY || '1', 10),
    ANALYTICS_CONCURRENCY: parseInt(process.env.JOB_ANALYTICS_CONCURRENCY || '5', 10),
    NOTIFICATION_CONCURRENCY: parseInt(process.env.JOB_NOTIFICATION_CONCURRENCY || '20', 10),
    CLEANUP_CONCURRENCY: parseInt(process.env.JOB_CLEANUP_CONCURRENCY || '3', 10),
    LEASE_MS: parseInt(process.env.JOB_LEASE_MS || '120000', 10),
    HEARTBEAT_MS: parseInt(process.env.JOB_HEARTBEAT_MS || '30000', 10),
    RECOVERY_INTERVAL_MS: parseInt(process.env.JOB_RECOVERY_INTERVAL_MS || '5000', 10),
    SCHEDULER_INTERVAL_MS: parseInt(process.env.JOB_SCHEDULER_INTERVAL_MS || '60000', 10),
    MAX_ATTEMPTS: parseInt(process.env.JOB_MAX_ATTEMPTS || '3', 10),
    MEDIA_MAX_ATTEMPTS: parseInt(process.env.JOB_MEDIA_MAX_ATTEMPTS || process.env.JOB_MAX_ATTEMPTS || '3', 10),
    // A media job already retries MEDIA_MAX_ATTEMPTS times. These are extra
    // full processing cycles for transient worker/storage failures.
    MEDIA_AUTO_RETRY_CYCLES: parseInt(process.env.JOB_MEDIA_AUTO_RETRY_CYCLES || '2', 10),
    MEDIA_AUTO_RETRY_DELAY_MS: parseInt(process.env.JOB_MEDIA_AUTO_RETRY_DELAY_MS || '60000', 10),
    MEDIA_AUTO_RETRY_RECOVERY_BATCH: parseInt(process.env.JOB_MEDIA_AUTO_RETRY_RECOVERY_BATCH || '25', 10),
    RETRY_BASE_DELAY_MS: parseInt(process.env.JOB_RETRY_BASE_DELAY_MS || '5000', 10),
    RETRY_MAX_DELAY_MS: parseInt(process.env.JOB_RETRY_MAX_DELAY_MS || '60000', 10),
    RETENTION_DAYS: parseInt(process.env.JOB_RETENTION_DAYS || '7', 10),
  },

  AI: {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY || '',
  },

  RANKING_PUBLIC_RESERVE: process.env.RANKING_PUBLIC_RESERVE === 'true',
  SOCKET: {
    COMMITTED_RELAY: process.env.SOCKET_COMMITTED_RELAY === 'true',
    CORS_ORIGIN: process.env.SOCKET_CORS_ORIGIN || 'http://localhost:3000',
  },

  LIVEKIT: {
    URL: process.env.LIVEKIT_URL || '',
    API_KEY: process.env.LIVEKIT_API_KEY || '',
    API_SECRET: process.env.LIVEKIT_API_SECRET || '',
  },
};
