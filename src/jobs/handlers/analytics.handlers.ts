import { livestreamService } from '../../modules/livestream/livestream.service';
import { JobHandler, LiveStreamPayload } from '../types/job.types';

export const handleFlushVideoViews: JobHandler = async () => {
  // View counters are now incremented directly after MongoDB view-dedupe succeeds.
  // This handler is retained so older pending jobs can complete safely.
};

export const handleFlushLiveAnalytics: JobHandler = async (job) => {
  const payload = job.payload as LiveStreamPayload;
  await livestreamService.persistAnalytics(String(payload.streamId));
};
