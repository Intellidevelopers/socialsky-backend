import { Types } from 'mongoose';
import { env } from '../../config/env';
import { IPost } from '../../modules/posts/posts.interface';
import Post from '../../modules/posts/posts.schema';
import { Sound } from '../../modules/sounds/sound.schema';
import { idOf } from '../../shared/services/audience.service';
import { allowedSoundUrl } from './video-sound.service';
import { queueService } from '../../shared/queues/queue.service';
import { JOB_TYPES } from '../constants/job-types';
import { JobModel } from '../models/job.model';
import { VideoProcessingPayload } from '../types/job.types';

export function recoveryPayload(post: IPost, soundUrl?: string): VideoProcessingPayload {
  return {
    videoEdit: post.videoEdit,
    postId: String(post._id),
    userId: String(post.user),
    sourceKey: post.storageKey || post.media?.[0]?.storageKey || '',
    sourceUrl: post.originalMediaUrl || post.media?.[0]?.originalUrl || post.mediaUrl || post.media?.[0]?.url || '',
    originalName: '',
    contentType: '',
    isReel: post.isReel,
    soundId: post.sound ? idOf(post.sound) : null,
    soundUrl: soundUrl ?? null,
    soundVolume: post.audioSettings?.soundVolume ?? 1,
    originalAudioVolume: post.audioSettings?.originalAudioVolume ?? 1,
    textOverlays: post.textOverlays || [],
  };
}

export function trustedVideoUrl(url: string) {
  return !!url && !!(
    (env.CDN.BASE_URL && url.startsWith(env.CDN.BASE_URL + '/')) ||
    (env.CLOUDINARY.CLOUD_NAME && url.startsWith(`https://res.cloudinary.com/${env.CLOUDINARY.CLOUD_NAME}/video/`))
  );
}

type RecoveryOptions = { limit?: number; after?: string; apply?: boolean };
const legacy = {
  mediaType: 'video' as const, isDeleted: false, processingDeadlineAt: null,
  mediaProcessingStatus: { $in: ['queued', 'processing'] as const },
};

export async function recoverStrandedVideos({ limit = 25, after, apply = false }: RecoveryOptions = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Expected limit between 1 and 100');
  if (after !== undefined && !Types.ObjectId.isValid(after)) throw new Error('Invalid cursor');
  if (apply) {
    const indexes = await JobModel.collection.indexes();
    if (!indexes.some(i => i.key.dedupeKey === 1 && Object.keys(i.key).length === 1 && i.unique && i.sparse)) {
      throw new Error('Install the sparse unique job deduplication index before recovery');
    }
  }

  // Keep raw sound IDs so a missing selected soundtrack is distinguishable
  // from a video whose owner never selected one.
  const rows = await Post.aggregate<IPost>([
    { $match: { ...legacy, ...(after ? { _id: { $gt: new Types.ObjectId(after) } } : {}) } },
    { $sort: { _id: 1 } }, { $limit: limit },
    { $project: { user: 1, media: { $slice: ['$media', 1] }, storageKey: 1, originalMediaUrl: 1,
      mediaUrl: 1, videoEdit: 1, audioSettings: 1, sound: 1, isReel: 1, textOverlays: 1, mediaRetryCount: 1, updatedAt: 1 } },
  ]);
  const ids = rows.map(row => String(row._id));
  // A terminal record also counts as existing. Never resurrect a failed or
  // cancelled event automatically just because its post is inconsistent.
  const linked = await JobModel.distinct('payload.postId', {
    type: JOB_TYPES.TRANSCODE_HLS, 'payload.postId': { $in: ids },
  });
  const alreadyLinked = new Set(linked.map(String));
  const sounds = await Sound.find({ _id: { $in: rows.flatMap(row => row.sound ? [row.sound] : []) } })
    .select('audioUrl source owner originalPost');
  const audio = new Map(sounds.map(row => [String(row._id), row]));
  const actions: Array<{ postId: string; action: string }> = [];
  for (const post of rows) {
    const postId = String(post._id);
    const record = (action: string) => actions.push({ postId, action });
    if (alreadyLinked.has(postId)) { record('existing-job'); continue; }
    const soundUrl = post.sound && post.user ? await allowedSoundUrl(audio.get(String(post.sound)), post.user) : null;
    if (post.sound && !soundUrl) { record('missing-sound'); continue; }
    const payload = recoveryPayload(post, soundUrl ?? undefined);
    const validSource = payload.sourceKey.startsWith('uploads/')
      ? payload.sourceKey.startsWith(`uploads/${post.user}/`)
      : trustedVideoUrl(payload.sourceUrl) && !/\.m3u8(?:$|\?)/i.test(payload.sourceUrl);
    if (!post.user || !validSource || !post.media?.length) { record('check-source'); continue; }
    if (!apply) { record('would-requeue'); continue; }
    const queued = await Post.db.transaction(async session => {
      const claimed = await Post.updateOne({
        ...legacy, _id: post._id, updatedAt: post.updatedAt ?? null,
      }, {
        $set: { mediaProcessingStatus: 'queued', 'media.0.processingStatus': 'queued',
          processingDeadlineAt: new Date(Date.now() + 30 * 60_000) },
      }, { session });
      if (!claimed.matchedCount) return false;
      await queueService.enqueueVideoProcessing(payload, { session, retryCycle: post.mediaRetryCount ?? 0 });
      return true;
    });
    record(queued ? 'requeued' : 'changed');
  }
  return { apply, actions, next: rows.length === limit ? ids[ids.length - 1] : null };
}
