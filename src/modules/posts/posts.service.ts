import { canInteract } from '../privacy-safety/interactions';
import { defaultAudience } from '../account-settings/audience';
import { libraryPage } from './creator-library';
import { assembleUpload } from './multipart';
import { publicMedia } from '../../shared/services/public-post';
import { notifyPublication, submission, submitOnce } from './publication';
import { validateType } from '../../shared/services/media-ingress';
import { filterVisiblePosts, visiblePostIds, visibleAuthorIds, idOf, requireVisiblePost } from '../../shared/services/audience.service';
import { Types } from 'mongoose';
import Post from './posts.schema';
import { User } from '../auth/auth.schema';
import { postRepository } from './posts.repository';
import * as authRepository from '../auth/auth.repository';
import { notificationService } from '../notifications/notifications.service';
import { reportService } from '../reports/reports.service';
import { mentionService } from '../mentions/mention.service';
import { hashtagService } from '../hashtags/hashtag.service';
import { resolveMentionedUsers } from '../../shared/utils/social-text.util';
import {
  CreatePostDto,
  UpdatePostDto,
  FeedQueryDto,
  CompleteSignedUploadDto,
} from './posts.types';
import type { RankedResponse } from '../ranking/ranking.interface';
import { rankingService } from '../ranking/ranking.service';
import { soundService } from '../sounds/sound.service';
import { textTemplateService } from './templates/text-template.service';
import {
  IPopulatedPost,
  IPopulatedComment,
  IPopulatedReply,
  IPopulatedUser,
  IPost,
  IComment,
  IReply,
  IMedia,
} from './posts.interface';
import cloudinary from '../../config/cloudinary';
import logger from '../../shared/logger';
import { cacheKeys, cacheService } from '../../shared/services/cache.service';
import { storageService, StorageUploadResult } from '../../shared/services/storage.service';
import { env } from '../../config/env';
import { isVideoReadyForPlayback } from './video-readiness';
import { buildMediaContract } from './media-contract';
import { ValidationError, NotFoundError, AuthorizationError } from '../../shared/errors/app-error';

const MIN_MEANINGFUL_VIEW_MS = 2000;

type HomeQuery = FeedQueryDto & { compact?: string };

function homeFeed(result: RankedResponse, query: HomeQuery) {
  return {
    posts: result.items,
    resetRequired: result.resetRequired ?? false,
    nextCursor: result.nextCursor,
    hasNextPage: result.hasMore,
    pagination: {
      cursor: query.cursor || null,
      nextCursor: result.nextCursor,
      limit: query.limit || 12,
      hasNextPage: result.hasMore,
    },
    // Keep the original duplicated fields for clients that rely on them.
    ...(query.compact !== '1' && {
      currentVideo: result.items[0] || null,
      preloadVideos: result.items.slice(1, 3),
    }),
  };
}

type ViewSignalInput = {
  watchDurationMs?: number;
  visibleMs?: number;
  completed?: boolean;
  source?: string;
  sessionId?: string;
};

const uploadMediaWithFallback = async (
  file: Express.Multer.File,
  key: string,
  cloudinaryOptions: any
): Promise<StorageUploadResult & { provider: 'r2' | 'cloudinary'; duration?: number; thumbnailUrl?: string }> => {
  try {
    const uploaded = await storageService.uploadFile(key, file);
    return { ...uploaded, provider: 'r2' };
  } catch (error: any) {
    const code = error?.Code || error?.name || 'unknown';
    if (!env.CLOUDINARY.CLOUD_NAME || !env.CLOUDINARY.API_KEY || !env.CLOUDINARY.API_SECRET) throw error;
    logger.warn('R2 upload unavailable, attempting configured fallback', { code });
    const result = await cloudinary.uploader.upload(file.path, cloudinaryOptions);
    const uploaded = { url: result.secure_url, publicId: result.public_id, duration: result.duration, thumbnailUrl: undefined };
    if (!uploaded?.url) {
      throw error;
    }

    return {
      key: uploaded.publicId || key,
      url: uploaded.url,
      cacheControl: env.CDN.ASSET_CACHE_CONTROL,
      provider: 'cloudinary',
      duration: uploaded.duration,
      thumbnailUrl: uploaded.thumbnailUrl,
    };
  }
};

export class PostService {
  // ── Helpers ────────────────────────────────────────────────────────────────

  private formatPost(post: IPost, requestingUserId: Types.ObjectId): IPopulatedPost {
    const userId = requestingUserId.toString();
    const likes = post.likes || [];
    const bookmarks = post.bookmarks || [];
    const comments = post.comments || [];
    const mediaAsset = buildMediaContract(post);
    const pending = post.mediaType === 'video' && !isVideoReadyForPlayback(post);

    return {
      _id:           post._id,
      user:          post.user as unknown as IPopulatedUser,
      text:          post.text,
      mediaType:     post.mediaType,
      mediaUrl:      pending ? null : post.playbackUrl || post.mediaUrl,
      originalMediaUrl: null,
      playbackUrl:   post.playbackUrl,
      mediaThumbnail: post.mediaThumbnail,
      mediaDuration: post.mediaDuration,
      mediaProcessingStatus: post.mediaProcessingStatus || 'none',
      mediaVariants: post.mediaVariants || [],
      mediaAsset,
      thumbnails:    post.thumbnails || {},
      media:         publicMedia(post),
      previewUrl:    post.previewUrl || null,
      isReel:        post.isReel !== false,
      sound:         post.sound || null,
      audioSettings: post.audioSettings || { originalAudioVolume: 1, soundVolume: 1 },
      textOverlays:  post.textOverlays || [],
      textTemplateId: post.textTemplateId || null,
      textStyle: post.textStyle || null,
      visibility:    post.visibility,
      allowComments: post.allowComments ?? true,
      isCommentAllowed: post.allowComments ?? true,
      background:    post.background || null,
      likesCount:    likes.length,
      commentsCount: comments.filter((c) => !c.isDeleted).length,
      bookmarksCount: bookmarks.length,
      sharesCount:   (post as any).sharesCount || 0,
      viewsCount:    post.views || 0,
      isLiked:       likes.map(String).includes(userId),
      isBookmarked:  bookmarks.map(String).includes(userId),
      isReposted:    (post.reposts || []).map(String).includes(userId),
      repostsCount:  (post.reposts || []).length,
      thumbnail: mediaAsset.thumbnailUrl,
      createdAt:     post.createdAt,
      updatedAt:     post.updatedAt,
    };
  }

  private formatComment(comment: IComment, requestingUserId: Types.ObjectId): IPopulatedComment {
    const userId = requestingUserId.toString();
    const likes = comment.likes || [];
    const replies = comment.replies || [];

    return {
      _id:          comment._id,
      user:         comment.user as unknown as IPopulatedUser,
      text:         comment.text,
      likes: likes.filter(id => String(id) === userId),
      likesCount:   likes.length,
      isLiked:      likes.map(String).includes(userId),
      repliesCount: replies.filter((r) => !r.isDeleted).length,
      replies:      replies
        .filter((r) => !r.isDeleted)
        .map((r) => this.formatReply(r, requestingUserId)),
      createdAt:    comment.createdAt,
    };
  }

  private formatReply(reply: IReply, requestingUserId: Types.ObjectId): IPopulatedReply {
    const userId = requestingUserId.toString();
    const likes = reply.likes || [];

    return {
      _id:           reply._id,
      user:          reply.user as unknown as IPopulatedUser,
      text:          reply.text,
      likes: likes.filter(id => String(id) === userId),
      likesCount:    likes.length,
      isLiked:       likes.map(String).includes(userId),
      mentionedUser: reply.mentionedUser as unknown as IPopulatedUser | null,
      replyId:       reply.replyId || null,
      createdAt:     reply.createdAt,
    };
  }

  private buildInteractionSummary(post: IPost, userId: Types.ObjectId, overrides: {
    isLiked?: boolean;
    isBookmarked?: boolean;
    changed?: boolean;
  } = {}) {
    const likes = post.likes || [];
    const bookmarks = post.bookmarks || [];
    const comments = post.comments || [];
    const isLiked = overrides.isLiked ?? likes.map(String).includes(userId.toString());
    const isBookmarked = overrides.isBookmarked ?? bookmarks.map(String).includes(userId.toString());

    return {
      liked: isLiked,
      likeCount: likes.length,
      isLiked,
      likesCount: likes.length,
      commentsCount: comments.filter((c) => !(c as any).isDeleted).length,
      bookmarked: isBookmarked,
      bookmarkCount: bookmarks.length,
      bookmarksCount: bookmarks.length,
      sharesCount: (post as any).sharesCount || 0,
      viewsCount: post.views || 0,
      changed: overrides.changed ?? true,
    };
  }

  private buildFeedPagination(query: FeedQueryDto, resultRaw: any, limit: number) {
    const cursor = query.cursor || null;
    const offset = cursor?.startsWith('feed:')
      ? Number(cursor.split(':')[2]) || 0
      : ((Number(query.page) || 1) - 1) * limit;

    return {
      page: Math.floor(offset / limit) + 1,
      cursor,
      nextCursor: resultRaw.nextCursor,
      limit,
      total: -1,
      totalPages: -1,
      hasNextPage: resultRaw.hasNextPage,
      hasPrevPage: offset > 0,
    };
  }

  // ── Feed (Unified Home Ranking) ──────────────────────────────────────────

  async getFeed(
    requestingUserId: Types.ObjectId,
    query: HomeQuery
  ): Promise<any> {
    // For You / Trending / Recommended unified via Ranking Engine
    const rankingResult = await rankingService.getForYouFeed(requestingUserId, {
      cursor: query.cursor,
      limit: query.limit,
      postId: query.postId,
    });

    return homeFeed(rankingResult, query);
  }

  async getGlobalFeed(
    requestingUserId: Types.ObjectId,
    type: 'trending' | 'recommended' | 'new',
    query: HomeQuery
  ): Promise<any> {
    return this.getFeed(requestingUserId, query);
  }

  async getFollowingFeed(
    requestingUserId: Types.ObjectId,
    query: HomeQuery
  ): Promise<any> {
    const rankingResult = await rankingService.getFollowingFeed(requestingUserId, {
      cursor: query.cursor,
      limit: query.limit,
    });

    return homeFeed(rankingResult, query);
  }

  async getFriendsFeed(
    requestingUserId: Types.ObjectId,
    query: HomeQuery
  ): Promise<any> {
    const rankingResult = await rankingService.getFriendsFeed(requestingUserId, {
      cursor: query.cursor,
      limit: query.limit,
    });

    return homeFeed(rankingResult, query);
  }

  async getUserPosts(
    userId: Types.ObjectId,
    query: FeedQueryDto,
    viewerId: Types.ObjectId = userId
  ): Promise<any> {
    const limit = Number(query.limit) || 10;
    const cursor = query.cursor || null;
    const resultRaw = await postRepository.getUserPosts(userId, query);

    const formattedPosts = (await filterVisiblePosts(String(viewerId), resultRaw.posts as unknown as IPost[])).map((p) =>
        this.formatPost(p, viewerId)
      );

    return {
      posts: formattedPosts,
      nextCursor: resultRaw.nextCursor,
      hasNextPage: resultRaw.hasNextPage,
      pagination: this.buildFeedPagination(query, resultRaw, limit),
    };
  }

  async getBookmarkedPosts(
    userId: Types.ObjectId,
    query: FeedQueryDto
  ) {
    const limit = Number(query.limit) || 10;
    const resultRaw = await libraryPage(userId, { ...query, limit });
    return {
      ...resultRaw,
      pagination: { ...this.buildFeedPagination(query, resultRaw, limit), hasPrevPage: !!query.cursor },
    };
  }

  async getLikedPosts(
    userId: Types.ObjectId,
    query: FeedQueryDto
  ) {
    const limit = Number(query.limit) || 10;
    const resultRaw = await postRepository.getLikedPosts(userId, query);

    const formattedPosts = (await filterVisiblePosts(String(userId), resultRaw.posts as unknown as IPost[])).map((p) =>
      this.formatPost(p, userId)
    );

    return {
      posts: formattedPosts,
      nextCursor: resultRaw.nextCursor,
      hasNextPage: resultRaw.hasNextPage,
      pagination: this.buildFeedPagination(query, resultRaw, limit),
    };
  }

  async getLikedVideos(owner: string, viewer: string, query: FeedQueryDto) {
    if (!(await visibleAuthorIds(viewer, [owner])).has(owner) ||
        !await canInteract('likedVideos', owner, viewer)) {
      throw new NotFoundError('Liked videos unavailable');
    }
    const rows = await postRepository.getLikedPosts(new Types.ObjectId(owner), query, true);
    // A list can never grant access to a post a visitor cannot already watch.
    const allowed = await filterVisiblePosts(viewer, rows.posts as unknown as IPost[]);
    return {
      posts: allowed.map(post => this.formatPost(post, new Types.ObjectId(viewer))),
      nextCursor: rows.nextCursor,
    };
  }

  async getTotalLikes(userId: Types.ObjectId): Promise<number> {
    return postRepository.getTotalLikes(userId);
  }

  // ── Get single post ────────────────────────────────────────────────────────

  async getPost(
    postId: string,
    requestingUserId: Types.ObjectId,
    page?: { limit: number; before?: number; commentId?: string },
  ) {
    const postObjectId = new Types.ObjectId(postId);
    const slice = page && await postRepository.threadPage(postObjectId, page.limit, page.before, page.commentId);
    const post = page ? slice : await postRepository.findById(postObjectId);
    if (!post) throw new NotFoundError('Post not found');

    const authors = await visibleAuthorIds(String(requestingUserId), post.comments.flatMap(c =>
      [idOf(c.user), ...(c.replies || []).map(r => idOf(r.user))]));
    const formatted = this.formatPost(post, requestingUserId);
    formatted.isCommentAllowed = formatted.allowComments &&
      await canInteract('comments', idOf(post.user), String(requestingUserId));
    if (slice) formatted.commentsCount = slice.total;
    const remaining = slice && page ? Math.min(page.before ?? slice.slots, slice.slots) - page.limit : 0;
    const result = {
      post: formatted,
      ...(page && { nextCommentCursor: page.limit && remaining > 0 ? remaining : null }),
      comments: post.comments
        .filter((c) => !c.isDeleted && authors.has(idOf(c.user)))
        .map((c) => {
          const comment = this.formatComment(c, requestingUserId);
          comment.replies = comment.replies.filter(r => authors.has(idOf(r.user)));
          comment.repliesCount = comment.replies.length;
          if (page) {
            const slots = (c as IComment & { replySlots: number }).replySlots;
            const left = (page.commentId ? page.before ?? slots : slots) - 10;
            comment.nextReplyCursor = left > 0 ? left : null;
          }
          return comment;
        }),
    };

    return result;
  }

  async incrementViews(postId: string, userId: Types.ObjectId, signal: ViewSignalInput = {}): Promise<number> {
    const viewDurationMs = Math.max(
      Number(signal.watchDurationMs) || 0,
      Number(signal.visibleMs) || 0
    );
    const isMeaningfulView = Boolean(signal.completed) || viewDurationMs >= MIN_MEANINGFUL_VIEW_MS;
    if (!isMeaningfulView) {
      return postRepository.getViewCount(new Types.ObjectId(postId));
    }

    const accepted = await cacheService.incrementUniqueView(postId, userId.toString());
    if (!accepted) {
      return postRepository.getViewCount(new Types.ObjectId(postId));
    }

    await cacheService.del([cacheKeys.stats(postId)]);
    return postRepository.incrementViewsBy(new Types.ObjectId(postId), 1);
  }

  async createSignedUpload(userId: Types.ObjectId, input: {
    fileName: string; contentType: string; mediaType: 'image' | 'video';
  }) {
    validateType(input.mediaType, input.contentType);
    const key = storageService.buildObjectKey(`uploads/${userId}/${input.mediaType}s`, input.fileName);
    return storageService.createSignedUploadUrl({ key, contentType: input.contentType, cacheControl: 'private,no-store' });
  }

  async completeSignedUpload(userId: Types.ObjectId, dto: CompleteSignedUploadDto, key?: string) {
    const { storageKey, mediaType, contentType } = dto;
    validateType(mediaType, contentType);
    const prefix = `uploads/${userId}/${mediaType}s/`;
    if (!storageKey.startsWith(prefix) || !/^[\w-]+(?:\.[a-z0-9]{1,10})?$/i.test(storageKey.slice(prefix.length))) {
      throw new ValidationError('storageKey is outside the signed upload scope');
    }
    return this.publish(userId, dto, [], key ?? storageKey.split('/').join(':'), dto);
  }

  async completeMultipart(userId: Types.ObjectId, key: string, generation: string, input: CreatePostDto) {
    const { claim, ...media } = await assembleUpload(userId, key, generation);
    const dto = { ...input, ...media, mediaType: 'video' as const };
    return this.publish(userId, dto, [], key, dto, claim);
  }

  async createPost(userId: Types.ObjectId, dto: CreatePostDto, files: Express.Multer.File[] = [], key?: string) {
    if (dto.mediaType === 'text') {
      if (!dto.text || files.length) throw new ValidationError('Text posts require text only');
    } else {
      if (!files.length || (dto.mediaType === 'video' && files.length !== 1)) {
        throw new ValidationError('Choose a single video or up to ten photos');
      }
      for (const file of files) validateType(dto.mediaType, file.mimetype);
    }
    return this.publish(userId, dto, files, key);
  }

  private async publish(userId: Types.ObjectId, dto: CreatePostDto, files: Express.Multer.File[], key?: string,
    signed?: CompleteSignedUploadDto, claim?: (session: import("mongoose").ClientSession) => Promise<void>): Promise<IPopulatedPost> {
    const { mediaType, soundId, text = '', textTemplateId, audioSettings, textOverlays } = dto;
    const video = mediaType === 'video';
    const intent = submission(userId, key, dto, files);
    const post = await submitOnce(intent, async () => {
      const visibility = dto.visibility ?? await defaultAudience(String(userId));
      const linkedSound = soundId ? await soundService.getSoundById(soundId) : null;
      if (soundId && !linkedSound) throw new ValidationError('Selected sound is unavailable');
      if (linkedSound) await soundService.assertCanUseSound(linkedSound, userId);
      if (mediaType === 'text' && textTemplateId && !textTemplateService.getTemplateById(textTemplateId)) {
        throw new ValidationError('Selected text template is unavailable');
      }
      const media: IMedia[] = [];
      const prefix = video ? `uploads/${userId}/source` : `posts/${userId}/images`;
      const add = (url: string, storageKey: string) => media.push({
        url, storageKey, processingStatus: video ? 'queued' : 'ready', originalUrl: video ? url : undefined,
      });
      if (signed) {
        const dest = storageService.buildObjectKey(prefix, signed.fileName);
        const uploaded = await storageService.promoteUpload(signed.storageKey, mediaType, signed.contentType, dest);
        add(uploaded.url, uploaded.key);
      } else {
        for (const file of files) {
          const dest = storageService.buildObjectKey(prefix, file.originalname);
          const uploaded = await uploadMediaWithFallback(file, dest, {
            folder: video ? 'posts/reels' : 'posts/images', resource_type: mediaType,
          });
          add(uploaded.url, uploaded.key);
        }
      }
      const first = media[0];
      const hashtags = await hashtagService.syncText(text, 'reel');
      const mentioned = await resolveMentionedUsers(text, userId);
      const data: Partial<IPost> = {
        videoEdit: dto.videoEdit,
        user: userId, text, hashtags, mentions: mentioned.map(m => m._id), mediaType, media,
        mediaUrl: first?.url || null, originalMediaUrl: video ? first.url : null, playbackUrl: null,
        mediaThumbnail: null, mediaDuration: null, mediaProcessingStatus: video ? 'queued' : 'ready',
        storageKey: first?.storageKey || null, playbackKey: null, mediaVariants: [], thumbnails: {},
        isReel: video ? dto.isReel ?? true : true, sound: linkedSound?._id || null,
        audioSettings: { originalAudioVolume: 1, soundVolume: 1, ...audioSettings },
        textOverlays: textOverlays || [], textTemplateId: textTemplateId || (mediaType === 'text' ? 'minimal' : null),
        textStyle: mediaType === 'text' ? (dto.textStyle || null) : null,
        visibility, allowComments: dto.allowComments ?? true, background: dto.background,
      };
      return { data, claim, job: video ? {
        videoEdit: dto.videoEdit,
        userId: String(userId), sourceKey: first.storageKey || '', sourceUrl: first.url,
        originalName: signed?.fileName || files[0].originalname, contentType: signed?.contentType || files[0].mimetype,
        isReel: dto.isReel ?? true, soundId: linkedSound ? String(linkedSound._id) : null,
        soundUrl: linkedSound?.audioUrl || null, soundVolume: audioSettings?.soundVolume ?? 1,
        originalAudioVolume: audioSettings?.originalAudioVolume ?? 1, textOverlays: textOverlays || [],
      } : undefined };
    });

    const populated = await postRepository.findById(post._id);
    if (!populated) throw new NotFoundError('Post unavailable');
    if (!video) {
      void notifyPublication(String(post._id)).catch(() => logger.warn('Publication notification failed'));
    }
    await cacheService.bumpNamespaceVersion('feed', String(userId));
    return this.formatPost(populated, userId);
  }

  async getUploadStatus(id: string, userId: string) {
    const owner = { _id: id, user: userId, isDeleted: false };
    let row = await Post.findOne(owner).select('mediaProcessingStatus processingDeadlineAt').lean();
    if (!row) throw new NotFoundError('Upload unavailable');
    if (['queued', 'processing'].includes(row.mediaProcessingStatus) && row.processingDeadlineAt &&
        row.processingDeadlineAt.getTime() <= Date.now()) {
      await Post.updateOne({ ...owner, mediaProcessingStatus: { $in: ['queued', 'processing'] },
        processingDeadlineAt: { $lte: new Date() } },
        { $set: { mediaProcessingStatus: 'failed', 'media.0.processingStatus': 'failed' } });
      row = await Post.findOne(owner).select('mediaProcessingStatus processingDeadlineAt').lean();
      if (!row) throw new NotFoundError('Upload unavailable');
    }
    const version = '1-' + row.mediaProcessingStatus + '-' + (row.processingDeadlineAt?.getTime() ?? 0);
    return { postId: id, status: row.mediaProcessingStatus, version, deadline: row.processingDeadlineAt };
  }

  async setRepost(postId: string, userId: Types.ObjectId, enabled: boolean) {
    const id = new Types.ObjectId(postId);
    const post = await Post.findOne({ _id: id, isDeleted: false }).select('user visibility mediaType mediaProcessingStatus playbackUrl mediaUrl media reposts').lean();
    if (!post) throw new NotFoundError('Post not found');
    if (enabled) {
      if (post.visibility !== 'public' || !isVideoReadyForPlayback(post)) {
        throw new AuthorizationError('Only public, available posts can be reposted');
      }
      if (String(post.user) === String(userId)) throw new ValidationError('You cannot repost your own post');
      const blocked = await User.exists({ $or: [
        { _id: userId, blockedUsers: post.user },
        { _id: post.user, blockedUsers: userId },
        { _id: post.user, 'privacy.privateAccount': true },
        { _id: post.user, 'privacy.reuse': false },
        { _id: post.user, $or: [{ suspendedAt: { $ne: null } }, { deletedAt: { $ne: null } }, { isEmailVerified: false }] },
      ] });
      if (blocked) throw new AuthorizationError('Post is unavailable');
    }
    const updated = await Post.findOneAndUpdate(
      { _id: id, isDeleted: false, ...(enabled ? { visibility: 'public', ...(post.mediaType === 'video' ? { mediaProcessingStatus: post.mediaProcessingStatus ?? null } : {}) } : {}) },
      enabled ? { $addToSet: { reposts: userId } } : { $pull: { reposts: userId } },
      { returnDocument: 'after' }
    ).select('reposts');
    if (!updated) throw new NotFoundError('Post is unavailable');
    await Promise.all([cacheService.bumpNamespaceVersion('feed', userId.toString()), cacheService.bumpNamespaceVersion('reposts', 'global')]);
    return { isReposted: (updated.reposts || []).some(id => String(id) === String(userId)), repostsCount: (updated.reposts || []).length };
  }

  // ── Update post ────────────────────────────────────────────────────────────

  async updatePost(
    postId: string,
    userId: Types.ObjectId,
    dto: UpdatePostDto
  ): Promise<IPopulatedPost> {
    const changes: UpdatePostDto = {};
    if (dto.visibility !== undefined) changes.visibility = dto.visibility;
    if (dto.allowComments !== undefined) changes.allowComments = dto.allowComments;
    if (dto.text !== undefined) changes.text = dto.text;
    if (!Object.keys(changes).length) throw new ValidationError('Choose a post setting to update');
    const post = await postRepository.update(new Types.ObjectId(postId), userId, changes);
    if (!post) throw new NotFoundError('Post not found or not authorized');
    return this.formatPost(post, userId);
  }

  // ── Delete post ────────────────────────────────────────────────────────────

  async deletePost(postId: string, userId: Types.ObjectId): Promise<void> {
    const deleted = await postRepository.softDelete(
      new Types.ObjectId(postId),
      userId
    );
    if (!deleted) throw new NotFoundError('Post not found or not authorized');
  }

  // ── Like / Unlike post ─────────────────────────────────────────────────────

  async likePost(postId: string, userId: Types.ObjectId) {
    const { post, changed } = await postRepository.likePost(
      new Types.ObjectId(postId),
      userId
    );
    if (!post) throw new NotFoundError('Post not found');

    await cacheService.del([cacheKeys.post(postId), cacheKeys.stats(postId)]);

    const postOwnerId = (post.user as any)._id || post.user;
    if (changed && postOwnerId && postOwnerId.toString() !== userId.toString()) {
      await notificationService.createNotification({
        recipient: postOwnerId as Types.ObjectId,
        sender: userId,
        type: 'like_post',
        post: post._id as Types.ObjectId,
      });
    }

    return this.buildInteractionSummary(post, userId, { isLiked: true, changed });
  }

  async unlikePost(postId: string, userId: Types.ObjectId) {
    const { post, changed } = await postRepository.unlikePost(
      new Types.ObjectId(postId),
      userId
    );
    if (!post) throw new NotFoundError('Post not found');

    await cacheService.del([cacheKeys.post(postId), cacheKeys.stats(postId)]);

    return this.buildInteractionSummary(post, userId, { isLiked: false, changed });
  }

  // ── Bookmark / Unbookmark ──────────────────────────────────────────────────

  async bookmarkPost(postId: string, userId: Types.ObjectId) {
    const { post, changed } = await postRepository.bookmarkPost(
      new Types.ObjectId(postId),
      userId
    );
    if (!post) throw new NotFoundError('Post not found');

    await cacheService.del([cacheKeys.post(postId), cacheKeys.stats(postId)]);

    const postOwnerId = (post.user as any)._id || post.user;
    if (changed && postOwnerId && postOwnerId.toString() !== userId.toString()) {
      await notificationService.createNotification({
        recipient: postOwnerId as Types.ObjectId,
        sender: userId,
        type: 'bookmark',
        post: post._id as Types.ObjectId,
      });
    }

    return this.buildInteractionSummary(post, userId, { isBookmarked: true, changed });
  }

  async unbookmarkPost(postId: string, userId: Types.ObjectId) {
    const { post, changed } = await postRepository.unbookmarkPost(
      new Types.ObjectId(postId),
      userId
    );
    if (!post) throw new NotFoundError('Post not found');

    await cacheService.del([cacheKeys.post(postId), cacheKeys.stats(postId)]);

    return this.buildInteractionSummary(post, userId, { isBookmarked: false, changed });
  }

  // ── Not Interested ─────────────────────────────────────────────────────────

  async notInterested(postId: string, userId: Types.ObjectId) {
    const success = await postRepository.notInterested(
      new Types.ObjectId(postId),
      userId
    );
    if (!success) throw new NotFoundError('Post not found or already marked as not interested');

    return { success: true };
  }

  // ── Report ─────────────────────────────────────────────────────────────────

  async reportPost(
     postId: string,
     userId: Types.ObjectId,
     data: { reason: string; description?: string }
   ) {
     const post = await postRepository.findById(new Types.ObjectId(postId));
     if (!post) throw new NotFoundError('Post not found');
 
     return reportService.createReport(userId, {
       targetType: post.isReel ? 'reel' : 'post',
       targetId: post._id.toString(),
       reason: data.reason,
       description: data.description,
     });
   }

  private async requireComments(postId: string, userId: Types.ObjectId) {
    const post = await Post.findOne({ _id: postId, isDeleted: false }).select('user allowComments').lean();
    if (!post) throw new NotFoundError('Post not found');
    if (post.allowComments === false || !await canInteract('comments', String(post.user), String(userId))) {
      throw new AuthorizationError('Comments are disabled for this post');
    }
  }

  // ── Comment on post ────────────────────────────────────────────────────────

  async addComment(
    postId: string,
    userId: Types.ObjectId,
    text: string
  ): Promise<IPopulatedComment> {
    await this.requireComments(postId, userId);

    // Process hashtags and mentions first
    const hashtags = await hashtagService.syncText(text, 'comment');
    const mentionedUsers = await resolveMentionedUsers(text, userId);
    const mentionIds = mentionedUsers.map(m => m._id);

    const updatedPost = await postRepository.addComment(
      new Types.ObjectId(postId),
      { user: userId, text, likes: [], replies: [], isDeleted: false, hashtags, mentions: mentionIds } as Partial<IComment>
    );
    if (!updatedPost) throw new NotFoundError('Post not found');

    const newComment = updatedPost.comments[0];

    // Create mentions with correct sourceId (comment._id)
    if (mentionedUsers.length > 0) {
      await mentionService.createMentions({
        text,
        actorId: userId,
        sourceType: 'comment',
        sourceId: newComment._id,
        postId: new Types.ObjectId(postId),
        commentId: newComment._id,
      });
    }

    // Trigger notification if the commenter is not the post owner
    const postOwnerId = (updatedPost.user as any)._id || updatedPost.user;
    if (newComment && postOwnerId && postOwnerId.toString() !== userId.toString()) {
      await notificationService.createNotification({
        recipient: postOwnerId as Types.ObjectId,
        sender: userId,
        type: 'comment',
        post: updatedPost._id as Types.ObjectId,
        comment: newComment._id as Types.ObjectId,
        text: text,
      });
    }

    await cacheService.del([cacheKeys.post(postId), cacheKeys.stats(postId)]);

    return this.formatComment(newComment, userId);
  }

  // ── Reply to comment ───────────────────────────────────────────────────────

  async addReply(
    postId: string,
    commentId: string,
    userId: Types.ObjectId,
    text: string,
    mentionedUserId?: string,
    replyId?: string
  ): Promise<IPopulatedReply> {
    await this.requireComments(postId, userId);
    // Replying is still allowed when the recipient has disabled tagging.
    // Omit the structured mention and its separate notification in that case.
    if (mentionedUserId && (!(await visibleAuthorIds(String(userId), [mentionedUserId], true)).has(mentionedUserId)
      || !await canInteract('mentions', mentionedUserId, String(userId)))) {
      mentionedUserId = undefined;
    }
    let updatedText = text;

    // If there's a mention, try to replace @username with @FullName
    if (mentionedUserId) {
      const mentionedUser = await authRepository.findUserById(mentionedUserId);
      if (mentionedUser) {
        const nameToUse = mentionedUser.fullName || mentionedUser.username;
        if (mentionedUser.username) {
          const mentionRegex = new RegExp(`@${mentionedUser.username}`, 'g');
          updatedText = updatedText.replace(mentionRegex, `@${nameToUse}`);
        }
      }
    }

    // Process hashtags and mentions first
    const hashtags = await hashtagService.syncText(updatedText, 'comment');
    const mentionedUsersFromText = await resolveMentionedUsers(updatedText, userId);
    const mentionIds = mentionedUsersFromText.map(m => m._id);

    const replyData: Partial<IReply> = {
      user:          userId,
      text:          updatedText,
      likes:         [],
      isDeleted:     false,
      mentionedUser: mentionedUserId
        ? new Types.ObjectId(mentionedUserId)
        : null,
      replyId: replyId ? new Types.ObjectId(replyId) : null,
      hashtags,
      mentions: mentionIds,
    };

    const updatedPost = await postRepository.addReply(
      new Types.ObjectId(postId),
      new Types.ObjectId(commentId),
      replyData
    );
    if (!updatedPost) throw new NotFoundError('Post or comment not found');

    const comment = updatedPost.comments.find(
      (c) => c._id.toString() === commentId
    );
    if (!comment) throw new NotFoundError('Comment not found');

    // Find the actual new reply by matching the text and user
    const replies = comment.replies || [];
    const newReply = [...replies].reverse().find(
      (r) => {
        const replyUserId = (r.user as any)?._id?.toString() || r.user?.toString();
        return replyUserId === userId.toString() && r.text === updatedText;
      }
    ) || replies[replies.length - 1];

    if (!newReply) {
      logger.error(`Failed to find new reply for comment ${commentId}`);
      return this.formatReply({} as IReply, userId); // Fallback to avoid breaking
    }

    // Update mentions with correct sourceId (reply._id)
    if (mentionedUsersFromText.length > 0) {
      await mentionService.createMentions({
        text: updatedText,
        actorId: userId,
        sourceType: 'reply',
        sourceId: newReply._id,
        postId: new Types.ObjectId(postId),
        commentId: new Types.ObjectId(commentId),
        replyId: newReply._id,
      });
    }

    // ── Trigger Notifications ──
    const notificationPromises = [];

    // 1. Notify comment owner (if replier is not comment owner)
    const commentOwnerId = (comment.user as any)._id || comment.user;
    if (commentOwnerId && commentOwnerId.toString() !== userId.toString()) {
      notificationPromises.push(
        notificationService.createNotification({
          recipient: commentOwnerId as Types.ObjectId,
          sender: userId,
          type: 'reply',
          post: updatedPost._id as Types.ObjectId,
          comment: comment._id as Types.ObjectId,
          reply: newReply._id as Types.ObjectId,
          text: updatedText,
        })
      );
    }

    // 2. Notify mentioned user (if mentioned and not self)
    if (mentionedUserId && mentionedUserId !== userId.toString()) {
      notificationPromises.push(
        notificationService.createNotification({
          recipient: new Types.ObjectId(mentionedUserId),
          sender: userId,
          type: 'mention',
          post: updatedPost._id as Types.ObjectId,
          comment: comment._id as Types.ObjectId,
          reply: newReply._id as Types.ObjectId,
          text: updatedText,
        })
      );
    }

    await Promise.all(notificationPromises);

    await cacheService.del([cacheKeys.post(postId), cacheKeys.stats(postId)]);

    return this.formatReply(newReply, userId);
  }

  // ── Delete comment or reply ────────────────────────────────────────────────

  async deleteComment(
    postId: string,
    commentId: string,
    userId: Types.ObjectId
  ): Promise<void> {
    const post = await postRepository.deleteComment(
      new Types.ObjectId(postId),
      new Types.ObjectId(commentId),
      userId
    );
    if (!post) throw new NotFoundError('Comment not found or not authorized');

    await cacheService.del([cacheKeys.post(postId), cacheKeys.stats(postId)]);
  }

  async deleteReply(
    postId: string,
    commentId: string,
    replyId: string,
    userId: Types.ObjectId
  ): Promise<void> {
    const post = await postRepository.deleteReply(
      new Types.ObjectId(postId),
      new Types.ObjectId(commentId),
      new Types.ObjectId(replyId),
      userId
    );
    if (!post) throw new NotFoundError('Reply not found or not authorized');

    await cacheService.del([cacheKeys.post(postId), cacheKeys.stats(postId)]);
  }

  // ── Like / Unlike comment ──────────────────────────────────────────────────

  async likeComment(postId: string, commentId: string, userId: Types.ObjectId) {
    const post = await postRepository.likeComment(
      new Types.ObjectId(postId),
      new Types.ObjectId(commentId),
      userId
    );
    if (!post) throw new NotFoundError('Post or comment not found');

    const comment = post.comments.find((c) => c._id.toString() === commentId);

    // Trigger notification if the liker is not the comment owner
    const commentOwnerId = comment ? (comment.user as any)._id || comment.user : null;
    if (commentOwnerId && commentOwnerId.toString() !== userId.toString()) {
      await notificationService.createNotification({
        recipient: commentOwnerId as Types.ObjectId,
        sender: userId,
        type: 'like_comment',
        post: post._id as Types.ObjectId,
        comment: comment?._id as Types.ObjectId,
      });
    }

    return { likesCount: comment?.likes.length ?? 0, isLiked: true };
  }

  async unlikeComment(postId: string, commentId: string, userId: Types.ObjectId) {
    const post = await postRepository.unlikeComment(
      new Types.ObjectId(postId),
      new Types.ObjectId(commentId),
      userId
    );
    if (!post) throw new NotFoundError('Post or comment not found');

    const comment = post.comments.find((c) => c._id.toString() === commentId);
    return { likesCount: comment?.likes.length ?? 0, isLiked: false };
  }

  // ── Like / Unlike reply ────────────────────────────────────────────────────

  async likeReply(
    postId: string,
    commentId: string,
    replyId: string,
    userId: Types.ObjectId
  ) {
    const post = await postRepository.likeReply(
      new Types.ObjectId(postId),
      new Types.ObjectId(commentId),
      new Types.ObjectId(replyId),
      userId
    );
    if (!post) throw new NotFoundError('Post, comment or reply not found');

    const comment = post.comments.find((c) => c._id.toString() === commentId);
    const reply   = comment?.replies.find((r) => r._id.toString() === replyId);

    // Trigger notification if the liker is not the reply owner
    const replyOwnerId = reply ? (reply.user as any)._id || reply.user : null;
    if (replyOwnerId && replyOwnerId.toString() !== userId.toString()) {
      await notificationService.createNotification({
        recipient: replyOwnerId as Types.ObjectId,
        sender: userId,
        type: 'like_reply',
        post: post._id as Types.ObjectId,
        comment: comment?._id as Types.ObjectId,
        reply: reply?._id as Types.ObjectId,
      });
    }

    return { likesCount: reply?.likes.length ?? 0, isLiked: true };
  }

  async unlikeReply(
    postId: string,
    commentId: string,
    replyId: string,
    userId: Types.ObjectId
  ) {
    const post = await postRepository.unlikeReply(
      new Types.ObjectId(postId),
      new Types.ObjectId(commentId),
      new Types.ObjectId(replyId),
      userId
    );
    if (!post) throw new NotFoundError('Post, comment or reply not found');

    const comment = post.comments.find((c) => c._id.toString() === commentId);
    const reply   = comment?.replies.find((r) => r._id.toString() === replyId);
    return { likesCount: reply?.likes.length ?? 0, isLiked: false };
  }

  // ── Stats Endpoint ──────────────────────────────────────────────────────────

  async getPostStats(postId: string, requestingUserId: Types.ObjectId) {
    await requireVisiblePost(String(requestingUserId), postId);
    // Viewer flags must not share a post-only cache key.
    const stats = await postRepository.getStatsById(new Types.ObjectId(postId), requestingUserId);
    if (!stats) throw new NotFoundError('Post unavailable');
    return stats;
  }

  async getBatchStats(rawIds: string[], requestingUserId: Types.ObjectId) {
    if (!rawIds || rawIds.length === 0) {
      throw new ValidationError('At least one post id is required');
    }
    if (rawIds.length > 50) {
      throw new ValidationError('Too many ids (max 50)');
    }

    const validObjectIds: Types.ObjectId[] = [];
    for (const id of rawIds) {
      try {
        validObjectIds.push(new Types.ObjectId(id));
      } catch {
      }
    }
    if (validObjectIds.length === 0) {
      return [];
    }

    const allowed = await visiblePostIds(String(requestingUserId), validObjectIds.map(String));
    return postRepository.getStatsByIds(validObjectIds.filter(id => allowed.has(String(id))), requestingUserId);
  }
}

export const postService = new PostService();
