import { createHash } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import Post from './posts.schema';
import { postRepository } from './posts.repository';
import { IPost } from './posts.interface';
import { CreatePostDto } from './posts.types';
import { queueService, VideoProcessingJob } from '../../shared/queues/queue.service';
import { AppError, ValidationError } from '../../shared/errors/app-error';
import { soundService } from '../sounds/sound.service';
import { followRepository } from '../follow/follow.repository';
import { notificationService } from '../notifications/notifications.service';
import { mentionService } from '../mentions/mention.service';
import logger from '../../shared/logger';

const processingWindow = 30 * 60 * 1000;
const inFlight = new Map<string, { hash: string; work: Promise<IPost> }>();

export function submission(user: Types.ObjectId, key: string | undefined, dto: CreatePostDto, files: Express.Multer.File[]) {
  if (key === undefined) return { user };
  if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(key)) throw new ValidationError('Invalid Idempotency-Key');
  const fields = Object.entries(dto).sort(([a], [b]) => a.localeCompare(b));
  const digests = files.map(f => [f.filename, f.mimetype, f.size]);
  const hash = createHash('sha256').update(JSON.stringify([fields, digests])).digest('hex');
  return { user, submissionKey: key, submissionHash: hash };
}

function conflict(): never {
  throw new AppError({ statusCode: 409, code: 'SUBMISSION_CONFLICT', message: 'Submission already used or cancelled' });
}

export async function submitOnce(intent: ReturnType<typeof submission>, prepare: () => Promise<{
  claim?: (session: mongoose.ClientSession) => Promise<void>;
  data: Partial<IPost>; job?: Omit<VideoProcessingJob, 'postId'>;
}>): Promise<IPost> {
  const { user, submissionKey, submissionHash } = intent;
  const id = String(user) + '/' + submissionKey;
  const pending = submissionKey && inFlight.get(id);
  if (pending) return pending.hash === submissionHash ? pending.work : conflict();
  const lookup = async () => {
    if (!submissionKey) return null;
    const existing = await Post.findOne({ user, submissionKey }).select('+submissionHash');
    if (existing && (existing.submissionHash !== submissionHash || existing.isDeleted)) conflict();
    return existing;
  };
  const submit = async () => {
    const existing = await lookup();
    if (existing) return existing;
    const { data, job, claim } = await prepare();
    try {
      // A crash before commit leaves neither record. After commit the durable job
      // is independently claimable even if HTTP acknowledgement was lost.
      if (!job) return await postRepository.create({ ...data, ...intent });
      return await mongoose.connection.transaction(async session => {
        await claim?.(session);
        const row = await postRepository.create({ ...data, ...intent,
          processingDeadlineAt: new Date(Date.now() + processingWindow) }, session);
        await queueService.enqueueVideoProcessing({ ...job, postId: String(row._id) }, { session });
        return row;
      });
    } catch (error: any) {
      if (error.code === 11000 && submissionKey) {
        const winner = await lookup();
        if (winner) return winner;
      }
      throw error;
    }
  };
  const work = submit();
  if (submissionKey) inFlight.set(id, { hash: submissionHash!, work });
  try { return await work; } finally { if (submissionKey) inFlight.delete(id); }
}

// A single ready transition permits fan-out. Delivery failures never change
// publication state. Avoid creating unbounded Promise arrays for large accounts.
export async function notifyPublication(postId: string) {
  const post = await Post.findOneAndUpdate({
    _id: postId, isDeleted: false, mediaProcessingStatus: 'ready', publicationNotifiedAt: null,
  }, { $set: { publicationNotifiedAt: new Date() } }).select('text user mentions visibility sound').lean();
  if (!post) return;
  if (post.sound) await soundService.incrementUsage(String((post.sound as any)._id ?? post.sound));
  if (post.visibility === 'private') return;
  if (post.mentions?.length) {
    await mentionService.createMentions({ text: post.text, actorId: post.user,
      sourceType: 'reel', sourceId: post._id, postId: post._id });
  }
  const followers = await followRepository.getFollowerIds(post.user);
  for (let i = 0; i < followers.length; i += 8) {
    await Promise.all(followers.slice(i, i + 8).map(id => notificationService.createNotification({
      recipient: new Types.ObjectId(id), sender: post.user, type: 'new_reel', post: post._id,
    }).catch(() => logger.warn('Could not notify follower of publication'))));
  }
}
