import { env } from '../../config/env';
import Post from '../../modules/posts/posts.schema';
import { visibleAuthorIds } from '../../shared/services/audience.service';
import { postRepository } from '../../modules/posts/posts.repository';
import { notifyPublication } from '../../modules/posts/publication';
import logger from '../../shared/logger';
import { queueService } from '../../shared/queues/queue.service';
import { cacheKeys, cacheService } from '../../shared/services/cache.service';
import { hlsService, InvalidVideoError } from '../../shared/services/hls.service';
import { SocketService } from '../../shared/services/socket.service';
import { storageService } from '../../shared/services/storage.service';
import { jobService } from '../services/job.service';
import { trustedVideoUrl } from '../services/video-recovery.service';
import { checkVideoSound } from '../services/video-sound.service';
import { LeaseLostError, PermanentJobError } from '../services/job.retry.service';
import { JobHandler, VideoProcessingPayload } from '../types/job.types';

async function notify(payload: VideoProcessingPayload, data: Record<string, unknown>) {
  // A cache/socket outage after commit cannot roll ready back to queued.
  try {
    await cacheService.del([cacheKeys.post(payload.postId)]);
  } catch {
    logger.warn('Media detail cache invalidation failed', { postId: payload.postId });
  }
  try {
    SocketService.emitToUser(payload.userId, 'post:video-processing', {
      postId: payload.postId, ...data, updatedAt: new Date().toISOString(),
    });
  } catch {
    logger.warn('Media status notification failed', { postId: payload.postId });
  }
}

function resolveSourceUrl(payload: VideoProcessingPayload): Promise<string> | string {
  if (payload.sourceKey?.startsWith('uploads/')) {
    return storageService.createSignedReadUrl(payload.sourceKey, 2 * 60 * 60);
  }
  const url = payload.sourceUrl;
  if (trustedVideoUrl(url)) return url;
  throw new InvalidVideoError('Missing trusted video source');
}

export const handleTranscodeHls: JobHandler = async (job, context) => {
  const payload = job.payload as VideoProcessingPayload;
  const { postId } = payload;
  const cycle = Number(job.metadata?.retryCycle ?? job.dedupeKey?.match(/:retry:(\d+)$/)?.[1] ?? 0);
  const active = await jobService.withLease(job, session =>
    postRepository.markProcessing(postId, 'processing', session, cycle));
  if (!active) return; // cancelled, expired, superseded or already published
  await notify(payload, { status: 'processing' });

  try {
    // Jobs created before sound IDs were recorded must still have the
    // exact URL selected on the post. Pin that ID for the rest of this run.
    const checked = { ...payload, soundId: await checkVideoSound(payload) };
    const sourceUrl = await resolveSourceUrl(payload);
    // Immutable per-attempt output prevents an expired process overwriting
    // files published by a later claim, even during an in-flight object PUT.
    const prefix = `posts/reels/${postId}/hls/${job._id}-${job.attempts}`;
    const result = await hlsService.processToHls(sourceUrl, prefix, {
      // Resolve current audience immediately before publication, never from
      // the queued snapshot. Enabling shared storage also requires edge ACLs.
      publicCacheEligible: async () => {
        if (checked.soundId) await checkVideoSound(checked);
        if (!env.HLS.PUBLIC_EDGE_CACHE) return false;
        const post = await Post.exists({ _id: postId, user: payload.userId, isDeleted: false,
          visibility: 'public', mediaProcessingStatus: 'processing' });
        return !!post && (await visibleAuthorIds(undefined, [payload.userId])).has(payload.userId);
      },
      videoEdit: payload.videoEdit,
      soundUrl: payload.soundUrl,
      soundVolume: payload.soundVolume,
      originalAudioVolume: payload.originalAudioVolume,
      textOverlays: payload.textOverlays,
      contentType: payload.contentType,
      signal: context.signal,
    });
    const post = await jobService.withLease(job, async session => {
      await checkVideoSound(checked, session);
      return postRepository.applyVideoProcessingResult(postId, result, session, cycle);
    });
    if (!post) return;
    try {
      await notifyPublication(postId);
    } catch {
      logger.warn('Post publication notification failed', { postId });
    }
    await notify(payload, {
      status: 'ready', progress: 100, playbackUrl: result.playbackUrl, thumbnailUrl: result.thumbnailUrl,
      variants: result.variants, post,
    });
  } catch (error) {
    if (error instanceof LeaseLostError || context.signal?.aborted) throw new LeaseLostError();
    const permanent = error instanceof InvalidVideoError;
    const status = await jobService.withLease(job, async session => {
      if (!permanent && job.attempts < job.maxAttempts) {
        return await postRepository.markProcessing(postId, 'queued', session, cycle) ? 'queued' : null;
      }
      if (!permanent) {
        const retryCycle = await postRepository.queueAutomaticMediaRetry(
          postId, env.JOBS.MEDIA_AUTO_RETRY_CYCLES, session, cycle
        );
        if (retryCycle !== null) {
          await queueService.enqueueVideoProcessing(payload, {
            retryCycle, delayMs: env.JOBS.MEDIA_AUTO_RETRY_DELAY_MS, session,
          });
          return 'queued';
        }
      }
      return await postRepository.markProcessing(postId, 'failed', session, cycle) ? 'failed' : null;
    });
    if (status) await notify(payload, {
      status, retrying: status === 'queued', attempt: job.attempts, maxAttempts: job.maxAttempts,
      ...(status === 'failed' ? { error: 'Video processing failed' } : {}),
    });
    if (permanent) throw new PermanentJobError(error.message);
    // Neither storage URLs nor tool command lines belong in job metadata.
    const code = (error as NodeJS.ErrnoException)?.code;
    throw new Error(code === 'ENOENT' ? 'Media tool unavailable' : 'Video processing failed');
  }
};
