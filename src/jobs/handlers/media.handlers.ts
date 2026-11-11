import { execFile } from 'child_process';
import { promisify } from 'util';
import { env } from '../../config/env';
import { postRepository } from '../../modules/posts/posts.repository';
import logger from '../../shared/logger';
import { hlsService } from '../../shared/services/hls.service';
import { SocketService } from '../../shared/services/socket.service';
import { storageService } from '../../shared/services/storage.service';
import { queueService } from '../../shared/queues/queue.service';
import { JobHandler, VideoProcessingPayload } from '../types/job.types';

const execFileAsync = promisify(execFile);
let ffmpegChecked = false;

const emitVideoProcessing = (userId: string | undefined, payload: Record<string, unknown>) => {
  if (!userId) return;

  SocketService.emitToUser(userId, 'post:video-processing', {
    ...payload,
    updatedAt: new Date().toISOString(),
  });
};

const assertFfmpegAvailable = async () => {
  if (ffmpegChecked) return;

  const binary = env.HLS.FFMPEG_PATH || 'ffmpeg';

  try {
    const { stdout, stderr } = await execFileAsync(binary, ['-version']);
    const firstLine = (stdout || stderr).split('\n')[0]?.trim();
    logger.info(`FFmpeg available for media worker: ${firstLine || binary}`);
    ffmpegChecked = true;
  } catch (error) {
    logger.error(`FFmpeg is not available. Install ffmpeg or set FFMPEG_PATH in .env. Tried: ${binary}`);
    throw error;
  }
};

export const handleTranscodeHls: JobHandler = async (job) => {
  const payload = job.payload as VideoProcessingPayload;

  try {
    // Keep all media prerequisites inside the retry boundary. A missing
    // binary or temporary storage-read failure is recoverable after the
    // worker/environment is fixed, just like a transcode failure.
    await assertFfmpegAvailable();
    const sourceUrl = await resolveSourceUrl(payload);
    await postRepository.markProcessing(payload.postId, 'processing');
    emitVideoProcessing(payload.userId, {
      postId: payload.postId,
      status: 'processing',
    });

    const outputPrefix = `posts/reels/${payload.postId}/hls`;
    const result = await hlsService.processToHls(sourceUrl, outputPrefix, {
      soundUrl: payload.soundUrl,
      soundVolume: payload.soundVolume,
      originalAudioVolume: payload.originalAudioVolume,
      textOverlays: payload.textOverlays,
    });
    const post = await postRepository.applyVideoProcessingResult(payload.postId, result);

    emitVideoProcessing(payload.userId, {
      postId: payload.postId,
      status: 'ready',
      progress: 100,
      playbackUrl: result.playbackUrl,
      thumbnailUrl: result.thumbnailUrl,
      variants: result.variants,
      post,
    });
  } catch (error) {
    const isFinalJobAttempt = job.attempts >= job.maxAttempts;

    // The job service will retry this same job. Do not show the post as failed
    // while it still has attempts remaining.
    if (!isFinalJobAttempt) {
      await postRepository.markProcessing(payload.postId, 'queued');
      emitVideoProcessing(payload.userId, {
        postId: payload.postId,
        status: 'queued',
        retrying: true,
        attempt: job.attempts,
        maxAttempts: job.maxAttempts,
      });
      throw error;
    }

    // After a terminal queue failure, schedule a new delayed cycle for
    // transient FFmpeg, worker, or storage outages. The repository atomically
    // caps this so a permanently invalid file cannot retry forever.
    const retryCycle = await postRepository.queueAutomaticMediaRetry(
      payload.postId,
      env.JOBS.MEDIA_AUTO_RETRY_CYCLES
    );

    if (retryCycle !== null) {
      await queueService.enqueueVideoProcessing(payload, {
        retryCycle,
        delayMs: env.JOBS.MEDIA_AUTO_RETRY_DELAY_MS,
      });
      emitVideoProcessing(payload.userId, {
        postId: payload.postId,
        status: 'queued',
        retrying: true,
        retryCycle,
        maxRetryCycles: env.JOBS.MEDIA_AUTO_RETRY_CYCLES,
      });
      throw error;
    }

    await postRepository.markProcessingFailed(payload.postId);
    emitVideoProcessing(payload.userId, {
      postId: payload.postId,
      status: 'failed',
      error: error instanceof Error ? error.message : 'Video processing failed',
    });
    throw error;
  }
};

const resolveSourceUrl = async (payload: VideoProcessingPayload): Promise<string> => {
  if (payload.sourceKey && payload.sourceKey.startsWith('uploads/')) {
    try {
      return await storageService.createSignedReadUrl(payload.sourceKey, 2 * 60 * 60);
    } catch (error) {
      logger.warn('Falling back to public video source URL for HLS processing', {
        postId: payload.postId,
        sourceKey: payload.sourceKey,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (!payload.sourceUrl) {
    throw new Error('Video processing source URL is missing');
  }

  return payload.sourceUrl;
};
