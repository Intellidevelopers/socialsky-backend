import { publicationCovers } from './post-thumbnail';
import { Types } from 'mongoose';
import { visibleFeedPosts } from '../../shared/services/audience.service';
import { AppError, NotFoundError, ValidationError } from '../../shared/errors/app-error';
import { queueService } from '../../shared/queues/queue.service';
import { publicPost } from '../../shared/services/public-post';
import { recoveryPayload, trustedVideoUrl } from '../../jobs/services/video-recovery.service';
import { soundService } from '../sounds/sound.service';
import Post from './posts.schema';
import { IPost } from './posts.interface';
import { FeedQueryDto } from './posts.types';
import { isVideoReadyForPlayback } from './video-readiness';

function page(query: FeedQueryDto) {
  const limit = Number(query.limit ?? 20);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50 ||
      (query.cursor !== undefined && (typeof query.cursor !== 'string' || !/^[a-f\d]{24}$/i.test(query.cursor)))) {
    throw new ValidationError('Invalid page or cursor');
  }
  return { limit, cursor: query.cursor ? new Types.ObjectId(query.cursor) : undefined };
}

// Walk stable post IDs even if a saved post was removed, deleted, blocked or
// made private. At most three batches per request. Never send interaction lists.
export async function libraryPage(viewer: Types.ObjectId, query: FeedQueryDto, sound?: Types.ObjectId) {
  const { limit, cursor } = page(query);
  const match = sound ? { sound, mediaType: 'video' } : { bookmarks: viewer };
  const selected: any[] = [];
  const batchSize = Math.max(20, limit + 1);
  let before = cursor;
  let hasNextPage = false;
  const count = (name: string) => ({ $size: { $ifNull: ['$' + name, []] } });
  const includes = (name: string) => ({ $in: [viewer, { $ifNull: ['$' + name, []] }] });
  scan: for (let i = 0; i < 3; i++) {
    const rows = await Post.aggregate([
      { $match: { ...match, isDeleted: false, ...(before ? { _id: { $lt: before } } : {}) } },
      { $sort: { _id: -1 } }, { $limit: batchSize + 1 },
      { $project: {
        user: 1, mediaType: 1, mediaProcessingStatus: 1, visibility: 1, text: 1, sound: 1, audioSettings: 1,
        media: 1, playbackUrl: 1, mediaUrl: 1, mediaDuration: 1, mediaThumbnail: 1, thumbnails: 1,
        previewUrl: 1, mediaVariants: 1, isReel: 1, background: 1, textStyle: 1, textOverlays: 1,
        textTemplateId: 1, allowComments: 1, sharesCount: 1, views: 1, createdAt: 1, updatedAt: 1, hashtags: 1,
        likesCount: count('likes'), bookmarksCount: count('bookmarks'), repostsCount: count('reposts'),
        isLiked: includes('likes'), isBookmarked: includes('bookmarks'), isReposted: includes('reposts'),
        commentsCount: { $size: { $filter: { input: { $ifNull: ['$comments', []] }, as: 'c', cond: { $ne: ['$$c.isDeleted', true] } } } },
      } },
    ]);
    hasNextPage = rows.length > batchSize;
    const { allowed } = await visibleFeedPosts(String(viewer), rows, false);
    for (const row of rows.slice(0, batchSize)) {
      if (allowed.has(String(row._id))) {
        if (selected.length === limit) { hasNextPage = true; break scan; }
        selected.push(row);
      }
      before = row._id;
    }
    if (!hasNextPage || selected.length === limit) break;
  }
  await Post.populate(selected, [
    { path: 'user', select: '_id username fullName profilePhoto isVerified', options: { lean: true } },
    { path: 'sound', select: '_id title artist audioUrl coverUrl duration source', options: { lean: true } },
  ]);
  return {
    posts: selected.filter(p => p.user).map(p => publicPost(p, String(viewer))),
    nextCursor: hasNextPage ? String(before) : null, hasNextPage,
  };
}

function usableSource(user: Types.ObjectId, key?: string | null, url?: string | null) {
  return key?.startsWith('uploads/') ? key.startsWith('uploads/' + user + '/source/') : trustedVideoUrl(url ?? '');
}

function historyCover(post: unknown) {
  const covers = publicationCovers(post);
  return { thumbnail: covers[0], fallbackThumbnail: covers[covers.length - 1] !== covers[0] ? covers[covers.length - 1] : undefined };
}

export async function publicationHistory(user: Types.ObjectId, query: FeedQueryDto) {
  const { limit, cursor } = page(query);
  const rows = await Post.find({ user, isDeleted: false, ...(cursor ? { _id: { $lt: cursor } } : {}) })
    .select('text mediaType createdAt visibility mediaProcessingStatus playbackUrl mediaUrl mediaDuration mediaRetryCount manualRetryAt storageKey originalMediaUrl media mediaThumbnail thumbnails thumbnailUrl thumbnail mediaAsset.thumbnailUrl')
    .sort({ _id: -1 }).limit(limit + 1).lean();
  return {
    items: rows.slice(0, limit).map(p => ({
      postId: p._id, ...historyCover(p), text: p.text?.slice(0, 120), mediaType: p.mediaType, visibility: p.visibility,
      createdAt: p.createdAt, duration: p.mediaDuration, retried: (p.mediaRetryCount ?? 0) > 0,
      status: isVideoReadyForPlayback(p) ? 'ready' : p.mediaProcessingStatus,
      canRetry: p.mediaType === 'video' && p.mediaProcessingStatus === 'failed' && !p.manualRetryAt &&
        usableSource(user, p.storageKey || p.media?.[0]?.storageKey, p.originalMediaUrl || p.media?.[0]?.originalUrl || p.mediaUrl || p.media?.[0]?.url),
    })),
    nextCursor: rows.length > limit ? String(rows[limit - 1]._id) : null,
  };
}

export async function retryPublication(user: Types.ObjectId, postId: string) {
  const id = new Types.ObjectId(postId);
  return Post.db.transaction(async session => {
    const filter = { user, _id: id, isDeleted: false, mediaType: 'video' as const };
    const [post] = await Post.aggregate<IPost>([
      { $match: filter },
      { $project: { user: 1, storageKey: 1, originalMediaUrl: 1, mediaUrl: 1, media: { $slice: ['$media', 1] },
        mediaRetryCount: 1, mediaProcessingStatus: 1, isReel: 1, sound: 1, audioSettings: 1, videoEdit: 1, textOverlays: 1, manualRetryAt: 1 } },
    ]).session(session);
    if (!post) throw new NotFoundError('Video unavailable');
    if (post.manualRetryAt && ['queued', 'processing', 'ready'].includes(post.mediaProcessingStatus)) {
      return { postId, status: post.mediaProcessingStatus };
    }
    if (post.manualRetryAt || post.mediaProcessingStatus !== 'failed') {
      throw new AppError({ code: 'RETRY_UNAVAILABLE', message: 'Cannot retry this video', statusCode: 409 });
    }
    const sound = post.sound ? await soundService.getSoundById(post.sound) : null;
    if (post.sound && !sound) throw new ValidationError('Sound unavailable');
    if (sound) await soundService.assertCanUseSound(sound, user, session);
    const payload = recoveryPayload(post, sound?.audioUrl);
    if (!usableSource(user, payload.sourceKey, payload.sourceUrl)) throw new ValidationError('Original file unavailable');
    const changed = await Post.updateOne({ ...filter, mediaProcessingStatus: 'failed', manualRetryAt: null }, {
      $inc: { mediaRetryCount: 1 },
      $set: { manualRetryAt: new Date(), processingDeadlineAt: new Date(Date.now() + 30 * 60_000),
        mediaProcessingStatus: 'queued', 'media.0.processingStatus': 'queued' },
    }, { session });
    if (!changed.modifiedCount) throw new ValidationError('Video status changed');
    await queueService.enqueueVideoProcessing(payload, { session, retryCycle: (post.mediaRetryCount ?? 0) + 1 });
    return { postId, status: 'queued' };
  });
}
