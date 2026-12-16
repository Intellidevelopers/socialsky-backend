export const JOB_TYPES = {
  TRANSCODE_HLS: 'transcode-hls',
  FLUSH_VIDEO_VIEWS: 'flush-video-views',
  FLUSH_LIVE_ANALYTICS: 'flush-live-analytics',
  ERASE_ACCOUNT: 'erase-account',
  CLEANUP_LIVE_STATE: 'cleanup-live-state',
  RECOMPUTE_TRENDING_HASHTAGS: 'recompute-trending-hashtags',
  SEND_PUSH_NOTIFICATION: 'send-push-notification',
  CHECK_PUSH_RECEIPTS: 'check-push-receipts',
} as const;

export type JobType = typeof JOB_TYPES[keyof typeof JOB_TYPES];

export const ALL_JOB_TYPES = Object.values(JOB_TYPES) as JobType[];

export const JOB_QUEUES = {
  VIDEO_PROCESSING: 'video-processing',
  THUMBNAIL_GENERATION: 'thumbnail-generation',
  ANALYTICS_PROCESSING: 'analytics-processing',
  NOTIFICATION_PROCESSING: 'notification-processing',
  FEED_REFRESH: 'feed-refresh',
  LIVE_ANALYTICS: 'live-analytics',
  ACCOUNT_ERASURE: 'account-erasure',
  LIVE_CLEANUP: 'live-cleanup',
  TRENDING_HASHTAGS: 'trending-hashtags',
} as const;

export type JobQueueName = typeof JOB_QUEUES[keyof typeof JOB_QUEUES];

export const ALL_JOB_QUEUES = Object.values(JOB_QUEUES) as JobQueueName[];

export const JOB_TYPE_TO_QUEUE: Record<JobType, JobQueueName> = {
  [JOB_TYPES.TRANSCODE_HLS]: JOB_QUEUES.VIDEO_PROCESSING,
  [JOB_TYPES.FLUSH_VIDEO_VIEWS]: JOB_QUEUES.ANALYTICS_PROCESSING,
  [JOB_TYPES.FLUSH_LIVE_ANALYTICS]: JOB_QUEUES.LIVE_ANALYTICS,
  [JOB_TYPES.ERASE_ACCOUNT]: JOB_QUEUES.ACCOUNT_ERASURE,
  [JOB_TYPES.CLEANUP_LIVE_STATE]: JOB_QUEUES.LIVE_CLEANUP,
  [JOB_TYPES.RECOMPUTE_TRENDING_HASHTAGS]: JOB_QUEUES.TRENDING_HASHTAGS,
  [JOB_TYPES.SEND_PUSH_NOTIFICATION]: JOB_QUEUES.NOTIFICATION_PROCESSING,
  [JOB_TYPES.CHECK_PUSH_RECEIPTS]: JOB_QUEUES.NOTIFICATION_PROCESSING,
};

export const JOB_PRIORITIES = {
  CRITICAL: 1,
  HIGH: 2,
  NORMAL: 3,
  LOW: 4,
} as const;

export type JobPriority = typeof JOB_PRIORITIES[keyof typeof JOB_PRIORITIES];
