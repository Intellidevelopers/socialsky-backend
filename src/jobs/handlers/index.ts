import { JOB_TYPES, JobType } from '../constants/job-types';
import { JobHandler } from '../types/job.types';
import { handleFlushLiveAnalytics, handleFlushVideoViews } from './analytics.handlers';
import { handleCleanupLiveState, handleRecomputeTrendingHashtags } from './cleanup.handlers';
import { handleTranscodeHls } from './media.handlers';
import { handleSendPushNotification } from './notification.handlers';

export const defaultJobHandlers: Partial<Record<JobType, JobHandler>> = {
  [JOB_TYPES.TRANSCODE_HLS]: handleTranscodeHls,
  [JOB_TYPES.FLUSH_VIDEO_VIEWS]: handleFlushVideoViews,
  [JOB_TYPES.FLUSH_LIVE_ANALYTICS]: handleFlushLiveAnalytics,
  [JOB_TYPES.CLEANUP_LIVE_STATE]: handleCleanupLiveState,
  [JOB_TYPES.RECOMPUTE_TRENDING_HASHTAGS]: handleRecomputeTrendingHashtags,
  [JOB_TYPES.SEND_PUSH_NOTIFICATION]: handleSendPushNotification,
};
