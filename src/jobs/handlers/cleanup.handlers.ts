import { livestreamService } from '../../modules/livestream/livestream.service';
import { hashtagService } from '../../modules/hashtags/hashtag.service';
import { JobHandler, LiveStreamPayload } from '../types/job.types';

export const handleCleanupLiveState: JobHandler = async (job) => {
  const payload = job.payload as LiveStreamPayload;
  await livestreamService.cleanupLiveState(String(payload.streamId));
};

export const handleRecomputeTrendingHashtags: JobHandler = async () => {
  await hashtagService.recomputeTrending();
};
