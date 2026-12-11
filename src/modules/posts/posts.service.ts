import { Types } from 'mongoose';
import Post from './posts.schema';
import { User } from '../auth/auth.schema';
import { postRepository } from './posts.repository';
import * as authRepository from '../auth/auth.repository';
import { followRepository } from '../follow/follow.repository';
import { notificationService } from '../notifications/notifications.service';
import { reportService } from '../reports/reports.service';
import { mentionService } from '../mentions/mention.service';
import { hashtagService } from '../hashtags/hashtag.service';
import { resolveMentionedUsers } from '../../shared/utils/social-text.util';
import {
  CreatePostDto,
  UpdatePostDto,
  FeedQueryDto,
  PaginatedResult,
  CompleteSignedUploadDto,
} from './posts.types';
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
import { cacheKeys, cacheService, CACHE_TTL } from '../../shared/services/cache.service';
import { storageService, StorageUploadResult } from '../../shared/services/storage.service';
import { queueService } from '../../shared/queues/queue.service';
import { env } from '../../config/env';
import { SocketService } from '../../shared/services/socket.service';
import { getVideoDuration, extractVideoThumbnail, trimVideoToMaxDuration, REEL_MAX_SECONDS } from '../../shared/services/video.service';
import { normalizeMediaDuration } from '../../shared/utils/media-duration';
import { isVideoReadyForPlayback } from './video-readiness';
import { buildMediaContract } from './media-contract';
import { ValidationError, NotFoundError, AuthorizationError } from '../../shared/errors/app-error';

const MIN_MEANINGFUL_VIEW_MS = 2000;

type ViewSignalInput = {
  watchDurationMs?: number;
  visibleMs?: number;
  completed?: boolean;
  source?: string;
  sessionId?: string;
};

const uploadToCloudinary = (fileBuffer: Buffer, options: any): Promise<any> => {
  return new Promise((resolve, reject) => {
    cloudinary.uploader.upload_stream(
      options,
      (error, result) => {
        if (error) return reject(error);
        resolve({
          url: result?.secure_url,
          publicId: result?.public_id,
          duration: result?.duration,
          thumbnailUrl: result?.secure_url?.replace(/\.[^/.]+$/, ".jpg"), // Basic thumbnail derivation
        });
      }
    ).end(fileBuffer);
  });
};

const deleteFromCloudinary = async (publicId: string, resourceType: string) => {
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
  } catch (error) {
    logger.error(`Failed to delete ${publicId} from Cloudinary:`, error);
  }
};

const uploadMediaWithFallback = async (
  file: Express.Multer.File,
  key: string,
  cloudinaryOptions: any
): Promise<StorageUploadResult & { provider: 'r2' | 'cloudinary'; duration?: number; thumbnailUrl?: string }> => {
  try {
    const uploaded = await storageService.uploadBuffer(
      key,
      file.buffer,
      file.mimetype,
      env.CDN.ASSET_CACHE_CONTROL
    );
    return { ...uploaded, provider: 'r2' };
  } catch (error: any) {
    const code = error?.Code || error?.name || 'unknown';
    logger.error(`R2 upload failed (${code}); falling back to Cloudinary for ${file.originalname}`);

    const uploaded = await uploadToCloudinary(file.buffer, cloudinaryOptions);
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

    return {
      _id:           post._id,
      user:          post.user as unknown as IPopulatedUser,
      text:          post.text,
      mediaType:     post.mediaType,
      mediaUrl:      post.mediaUrl,
      originalMediaUrl: post.originalMediaUrl || null,
      playbackUrl:   post.playbackUrl,
      mediaThumbnail: post.mediaThumbnail,
      mediaDuration: post.mediaDuration,
      mediaProcessingStatus: post.mediaProcessingStatus || 'none',
      mediaVariants: post.mediaVariants || [],
      mediaAsset,
      thumbnails:    post.thumbnails || {},
      media:         post.media || [],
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
      likes:        likes,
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
      likes:         likes,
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
    query: FeedQueryDto
  ): Promise<any> {
    // Route directly to the Home ranking engine
    const rankingResult = await rankingService.getForYouFeed(requestingUserId, {
      cursor: query.cursor,
      limit: query.limit,
      postId: query.postId,
    });

    return {
      posts: rankingResult.items,
      nextCursor: rankingResult.nextCursor,
      hasNextPage: rankingResult.hasMore,
      pagination: {
        cursor: query.cursor || null,
        nextCursor: rankingResult.nextCursor,
        limit: query.limit || 12,
        hasNextPage: rankingResult.hasMore,
      },
      currentVideo: rankingResult.items[0] || null,
      preloadVideos: rankingResult.items.slice(1, 3),
    };
  }

  async getGlobalFeed(
    requestingUserId: Types.ObjectId,
    type: 'trending' | 'recommended' | 'new',
    query: FeedQueryDto
  ): Promise<any> {
    // For You / Trending / Recommended unified via Ranking Engine
    const rankingResult = await rankingService.getForYouFeed(requestingUserId, {
      cursor: query.cursor,
      limit: query.limit,
      postId: query.postId,
    });

    return {
      posts: rankingResult.items,
      nextCursor: rankingResult.nextCursor,
      hasNextPage: rankingResult.hasMore,
      pagination: {
        cursor: query.cursor || null,
        nextCursor: rankingResult.nextCursor,
        limit: query.limit || 12,
        hasNextPage: rankingResult.hasMore,
      },
      currentVideo: rankingResult.items[0] || null,
      preloadVideos: rankingResult.items.slice(1, 3),
    };
  }

  async getFollowingFeed(
    requestingUserId: Types.ObjectId,
    query: FeedQueryDto
  ): Promise<any> {
    const rankingResult = await rankingService.getFollowingFeed(requestingUserId, {
      cursor: query.cursor,
      limit: query.limit,
    });

    return {
      posts: rankingResult.items,
      nextCursor: rankingResult.nextCursor,
      hasNextPage: rankingResult.hasMore,
      pagination: {
        cursor: query.cursor || null,
        nextCursor: rankingResult.nextCursor,
        limit: query.limit || 12,
        hasNextPage: rankingResult.hasMore,
      },
      currentVideo: rankingResult.items[0] || null,
      preloadVideos: rankingResult.items.slice(1, 3),
    };
  }

  async getFriendsFeed(
    requestingUserId: Types.ObjectId,
    query: FeedQueryDto
  ): Promise<any> {
    const rankingResult = await rankingService.getFriendsFeed(requestingUserId, {
      cursor: query.cursor,
      limit: query.limit,
    });

    return {
      posts: rankingResult.items,
      nextCursor: rankingResult.nextCursor,
      hasNextPage: rankingResult.hasMore,
      pagination: {
        cursor: query.cursor || null,
        nextCursor: rankingResult.nextCursor,
        limit: query.limit || 12,
        hasNextPage: rankingResult.hasMore,
      },
      currentVideo: rankingResult.items[0] || null,
      preloadVideos: rankingResult.items.slice(1, 3),
    };
  }

  async getUserPosts(
    userId: Types.ObjectId,
    query: FeedQueryDto
  ): Promise<any> {
    const limit = Number(query.limit) || 10;
    const cursor = query.cursor || null;
    const resultRaw = await postRepository.getUserPosts(userId, query);

    const formattedPosts = (resultRaw.posts as unknown as IPost[]).map((p) =>
        this.formatPost(p, userId)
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
    const resultRaw = await postRepository.getBookmarkedPosts(userId, query);

    const formattedPosts = (resultRaw.posts as unknown as IPost[]).map((p) =>
      this.formatPost(p, userId)
    );

    return {
      posts: formattedPosts,
      nextCursor: resultRaw.nextCursor,
      hasNextPage: resultRaw.hasNextPage,
      pagination: this.buildFeedPagination(query, resultRaw, limit),
    };
  }

  async getLikedPosts(
    userId: Types.ObjectId,
    query: FeedQueryDto
  ) {
    const limit = Number(query.limit) || 10;
    const resultRaw = await postRepository.getLikedPosts(userId, query);

    const formattedPosts = (resultRaw.posts as unknown as IPost[]).map((p) =>
      this.formatPost(p, userId)
    );

    return {
      posts: formattedPosts,
      nextCursor: resultRaw.nextCursor,
      hasNextPage: resultRaw.hasNextPage,
      pagination: this.buildFeedPagination(query, resultRaw, limit),
    };
  }

  async getTotalLikes(userId: Types.ObjectId): Promise<number> {
    return postRepository.getTotalLikes(userId);
  }

  // ── Get single post ────────────────────────────────────────────────────────

  async getPost(
    postId: string,
    requestingUserId: Types.ObjectId
  ): Promise<{ post: IPopulatedPost; comments: IPopulatedComment[] }> {
    const postObjectId = new Types.ObjectId(postId);

    const post = await postRepository.findById(postObjectId);
    if (!post) throw new Error('Post not found');

    const result = {
      post:     this.formatPost(post, requestingUserId),
      comments: post.comments
        .filter((c) => !c.isDeleted)
        .map((c) => this.formatComment(c, requestingUserId)),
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
    fileName: string;
    contentType: string;
    mediaType: 'image' | 'video';
  }) {
    const prefix = input.mediaType === 'video' ? `uploads/${userId}/videos` : `uploads/${userId}/images`;
    const key = storageService.buildObjectKey(prefix, input.fileName);
    return storageService.createSignedUploadUrl({
      key,
      contentType: input.contentType,
      cacheControl: env.CDN.ASSET_CACHE_CONTROL,
    });
  }

  async completeSignedUpload(
    userId: Types.ObjectId,
    dto: CompleteSignedUploadDto
  ): Promise<IPopulatedPost> {
    const {
      storageKey,
      fileName,
      contentType,
      mediaType,
      text,
      visibility = 'public',
      allowComments = true,
      background,
      soundId,
      audioSettings,
      textOverlays,
      textTemplateId,
      textStyle,
      duration,
      thumbnailUrl,
      thumbnails,
    } = dto;

    const expectedPrefix = mediaType === 'video'
      ? `uploads/${userId.toString()}/videos/`
      : `uploads/${userId.toString()}/images/`;
    if (!storageKey.startsWith(expectedPrefix)) {
      throw new ValidationError('storageKey is outside the signed upload scope');
    }

    await storageService.assertObjectExists(storageKey);

    let linkedSound: any = null;
    if (soundId) {
      linkedSound = await soundService.getSoundById(soundId);
      if (!linkedSound) throw new Error('Selected sound is unavailable');
      soundService.assertCanUseSound(linkedSound, userId);
      soundService.incrementUsage(soundId).catch((err) =>
        logger.warn(`Failed to increment sound usage for ${soundId}:`, err)
      );
    }
    if (mediaType === 'text' && textTemplateId && !textTemplateService.getTemplateById(textTemplateId)) {
      throw new Error('Selected text template is unavailable');
    }

    const publicUrl = storageService.publicUrl(storageKey);
    const isVideo = mediaType === 'video';
    const processingStatus = isVideo ? 'queued' : 'ready';
    const normalizedThumbnails = thumbnails || (thumbnailUrl ? {
      small: thumbnailUrl,
      medium: thumbnailUrl,
      large: thumbnailUrl,
    } : {});
    const mediaItems: IMedia[] = [{
      url: publicUrl,
      playbackUrl: isVideo ? publicUrl : null,
      thumbnail: thumbnailUrl || undefined,
      duration: normalizeMediaDuration(duration) ?? undefined,
      storageKey,
      processingStatus,
      thumbnails: normalizedThumbnails,
      originalUrl: isVideo ? publicUrl : undefined,
    }];

    const hashtags = await hashtagService.syncText(text || '', 'reel');
    const mentionedUsers = await resolveMentionedUsers(text || '', userId);
    const mentionIds = mentionedUsers.map(m => m._id);

    const post = await postRepository.create({
      user: userId,
      text: text || '',
      hashtags,
      mentions: mentionIds,
      mediaType,
      mediaUrl: publicUrl,
      originalMediaUrl: isVideo ? publicUrl : null,
      playbackUrl: isVideo ? publicUrl : null,
      mediaThumbnail: thumbnailUrl || null,
      mediaDuration: normalizeMediaDuration(duration),
      mediaProcessingStatus: processingStatus,
      storageKey,
      playbackKey: null,
      mediaVariants: [],
      thumbnails: normalizedThumbnails,
      media: mediaItems,
      isReel: true,
      sound: linkedSound ? linkedSound._id : null,
      audioSettings: audioSettings || { originalAudioVolume: 1, soundVolume: 1 },
      textOverlays: textOverlays || [],
      textTemplateId: textTemplateId || null,
      textStyle: textStyle || null,
      visibility,
      allowComments,
      background,
    });

    if (isVideo) {
      await queueService.enqueueVideoProcessing({
        postId: post._id.toString(),
        userId: userId.toString(),
        sourceKey: storageKey,
        sourceUrl: publicUrl,
        originalName: fileName,
        contentType,
        isReel: true,
        soundUrl: linkedSound?.audioUrl || null,
        soundVolume: audioSettings?.soundVolume ?? 1.0,
        originalAudioVolume: audioSettings?.originalAudioVolume ?? 1.0,
        textOverlays: textOverlays || [],
      });
    }

    if (mentionedUsers.length > 0) {
      await mentionService.createMentions({
        text: text || '',
        actorId: userId,
        sourceType: 'reel',
        sourceId: post._id,
        postId: post._id,
      });
    }

    const populated = await postRepository.findById(post._id as Types.ObjectId);
    if (!populated) throw new Error('Failed to create post from signed upload');
    const formattedPost = this.formatPost(populated, userId);

    await cacheService.bumpNamespaceVersion('feed', userId.toString());

    SocketService.emitToAll('reel:created', formattedPost);

    return formattedPost;
  }

  // ── Create post ────────────────────────────────────────────────────────────

  async createPost(
    userId: Types.ObjectId,
    dto: CreatePostDto,
    files?: Express.Multer.File[]
  ): Promise<IPopulatedPost> {
    const {
      text,
      mediaType,
      visibility = 'public',
      allowComments = true,
      background,
      soundId,
      audioSettings,
      textOverlays,
      textTemplateId,
      textStyle,
    } = dto;

    // Everything published defaults to Home content (isReel = true)
    const isReel = true;

    if (mediaType !== 'text' && (!files || files.length === 0)) {
      throw new Error(`At least one ${mediaType} file is required for this post type`);
    }
    if (!text && mediaType === 'text') {
      throw new Error('Text content is required for text posts');
    }

    // Verify sound if provided
    let linkedSound: any = null;
    if (soundId) {
      linkedSound = await soundService.getSoundById(soundId);
      if (!linkedSound) throw new Error('Selected sound is unavailable');
      soundService.assertCanUseSound(linkedSound, userId);
      soundService.incrementUsage(soundId).catch((err) =>
        logger.warn(`Failed to increment sound usage for ${soundId}:`, err)
      );
    }
    if (mediaType === 'text' && textTemplateId && !textTemplateService.getTemplateById(textTemplateId)) {
      throw new Error('Selected text template is unavailable');
    }

    const mediaItems: IMedia[] = [];

    if (files && files.length > 0) {
      for (const file of files) {
        if (mediaType === 'image') {
          const key = storageService.buildObjectKey(`posts/${userId}/images`, file.originalname);
          const uploaded = await uploadMediaWithFallback(file, key, {
            folder: 'posts/images',
            resource_type: 'image',
          });
          mediaItems.push({ url: uploaded.url, storageKey: uploaded.key, processingStatus: 'ready' });
        } else if (mediaType === 'video') {
          let fileBufferToUse = file.buffer;
          let wasTrimmed = false;
          
          // First check video duration to see if we need to trim
          try {
            const originalDuration = await getVideoDuration(file.buffer);
            if (originalDuration > REEL_MAX_SECONDS) {
              logger.info(`Trimming video from ${originalDuration}s to ${REEL_MAX_SECONDS}s`);
              const trimmedVideo = await trimVideoToMaxDuration(file.buffer, REEL_MAX_SECONDS);
              // Convert data URL back to buffer
              const base64Data = trimmedVideo.url.split(',')[1];
              fileBufferToUse = Buffer.from(base64Data, 'base64');
              wasTrimmed = true;
            }
          } catch (error) {
            logger.error('Failed to check/trim video duration:', error);
          }

          // Create a "virtual" file object with the trimmed buffer (if applicable)
          const fileToUpload = {
            ...file,
            buffer: fileBufferToUse
          };

          const sourceKey = storageService.buildObjectKey(`uploads/${userId}/videos`, file.originalname);
          const uploaded = await uploadMediaWithFallback(fileToUpload, sourceKey, {
            folder: isReel ? 'posts/reels' : 'posts/videos',
            resource_type: 'video',
            eager: [{ format: 'jpg', transformation: [{ start_offset: '1' }] }],
          });

          let duration: number | undefined;
          let thumbnailUrl: string | undefined;
          let thumbnails: { small?: string; medium?: string; large?: string } = {};

          // If we're using R2, we need to get duration and generate thumbnails ourselves
          if (uploaded.provider === 'r2') {
            try {
              duration = await getVideoDuration(fileBufferToUse);
            } catch (error) {
              logger.warn('Could not determine uploaded video duration:', error);
            }
            try {
              // Generate thumbnails from trimmed buffer
              console.log('Generating thumbnails');
              const [smallThumbBuffer, mediumThumbBuffer, largeThumbBuffer] = await Promise.all([
                extractVideoThumbnail(fileBufferToUse, '240x?'),
                extractVideoThumbnail(fileBufferToUse, '480x?'),
                extractVideoThumbnail(fileBufferToUse, '720x?')
              ]);
              console.log('Generated thumbnails, sizes:', smallThumbBuffer.length, mediumThumbBuffer.length, largeThumbBuffer.length);
              
              // Upload thumbnails to R2
              const thumbKeyPrefix = sourceKey.replace(/\.[^/.]+$/, '');
              const smallThumbKey = `${thumbKeyPrefix}/small.jpg`;
              const mediumThumbKey = `${thumbKeyPrefix}/medium.jpg`;
              const largeThumbKey = `${thumbKeyPrefix}/large.jpg`;
              console.log('Uploading thumbnails to keys:', smallThumbKey, mediumThumbKey, largeThumbKey);
              
              await Promise.all([
                storageService.uploadBuffer(smallThumbKey, smallThumbBuffer, 'image/jpeg', env.CDN.ASSET_CACHE_CONTROL),
                storageService.uploadBuffer(mediumThumbKey, mediumThumbBuffer, 'image/jpeg', env.CDN.ASSET_CACHE_CONTROL),
                storageService.uploadBuffer(largeThumbKey, largeThumbBuffer, 'image/jpeg', env.CDN.ASSET_CACHE_CONTROL)
              ]);
              console.log('Uploaded thumbnails');
              
              thumbnails = {
                small: storageService.publicUrl(smallThumbKey),
                medium: storageService.publicUrl(mediumThumbKey),
                large: storageService.publicUrl(largeThumbKey)
              };
              thumbnailUrl = thumbnails.large;
              console.log('Set thumbnailUrl:', thumbnailUrl);
            } catch (error) {
              logger.error('Failed to process video for R2 upload:', error);
              console.error('Detailed error processing video for R2 upload:', error);
            }
          } else {
            // Using Cloudinary, use their provided values
            duration = normalizeMediaDuration(uploaded.duration) ?? undefined;
            thumbnailUrl = uploaded.thumbnailUrl;
            if (thumbnailUrl) {
              thumbnails = {
                small: thumbnailUrl,
                medium: thumbnailUrl,
                large: thumbnailUrl
              };
            }
          }

          mediaItems.push({
            url: uploaded.url,
            playbackUrl: uploaded.url, // This will be updated by HLS processing
            thumbnail: thumbnailUrl,
            duration: normalizeMediaDuration(duration) ?? undefined,
            storageKey: uploaded.key,
            processingStatus: 'processing', // Mark as processing
            thumbnails,
            originalUrl: uploaded.url // Keep original URL preserved
          });
        }
      }
    }

    // For backward compatibility and single-item focus in some UI parts, 
    // we still populate the top-level media fields from the first item.
    const firstMedia = mediaItems[0] || null;

    // Process hashtags and mentions
    const hashtags = await hashtagService.syncText(text || '', isReel ? 'reel' : 'post');
    const mentionedUsers = await resolveMentionedUsers(text || '', userId);
    // Extract mention IDs
    const mentionIds = mentionedUsers.map(m => m._id);

    const post = await postRepository.create({
      user: userId,
      text: text || '',
      hashtags,
      mentions: mentionIds,
      mediaType,
      mediaUrl: firstMedia?.url || null,
      originalMediaUrl: mediaType === 'video' ? (firstMedia?.url || null) : null,
      playbackUrl: firstMedia?.playbackUrl || null,
      mediaThumbnail: firstMedia?.thumbnail || null,
      mediaDuration: normalizeMediaDuration(firstMedia?.duration),
      mediaProcessingStatus: mediaType === 'video' ? 'processing' : 'ready',
      storageKey: firstMedia?.storageKey || null,
      playbackKey: null,
      mediaVariants: [],
      thumbnails: firstMedia?.thumbnails || {},
      media: mediaItems,
      isReel: true,
      sound: linkedSound ? linkedSound._id : null,
      audioSettings: audioSettings || { originalAudioVolume: 1, soundVolume: 1 },
      textOverlays: textOverlays || [],
      textTemplateId: textTemplateId || (mediaType === 'text' ? 'minimal' : null),
      textStyle: mediaType === 'text' ? (textStyle || null) : null,
      visibility,
      allowComments,
      background,
    });

    // Queue HLS processing for videos (asynchronous media pipeline)
    if (mediaType === 'video' && firstMedia) {
      await queueService.enqueueVideoProcessing({
        postId: post._id.toString(),
        userId: userId.toString(),
        sourceKey: firstMedia.storageKey || '',
        sourceUrl: firstMedia.url || '',
        originalName: files?.[0]?.originalname || '',
        contentType: files?.[0]?.mimetype || '',
        isReel: true,
        soundUrl: linkedSound?.audioUrl || null,
        soundVolume: audioSettings?.soundVolume ?? 1.0,
        originalAudioVolume: audioSettings?.originalAudioVolume ?? 1.0,
        textOverlays: textOverlays || [],
      });
    }

    // Now update mentions with correct sourceId
    if (mentionedUsers.length > 0) {
      // Re-create mentions with correct sourceId (we could do this more efficiently but this is safe)
      await mentionService.createMentions({
        text: text || '',
        actorId: userId,
        sourceType: isReel ? 'reel' : 'post',
        sourceId: post._id,
        postId: post._id,
      });
    }

    const populated = await postRepository.findById(post._id as Types.ObjectId);
    if (!populated) throw new Error('Failed to create post');

    const formattedPost = this.formatPost(populated, userId);

    // Move the creator's feed cache to a fresh namespace instead of scanning
    // and deleting feed keys in the request path. Followers' cached feeds still
    // expire naturally via short TTLs, and socket events notify active clients.
    await cacheService.bumpNamespaceVersion('feed', userId.toString());

    // Get followers for socket emission and push notifications
    const followerIds = await followRepository.getFollowerIds(userId);

    // Emit real-time post event immediately (even if still processing)
    if (isReel) {
      SocketService.emitToAll('reel:created', formattedPost);
    } else {
      [userId.toString(), ...followerIds].forEach(id => {
        SocketService.emitToUser(id, 'post:created', formattedPost);
      });
    }

    // Notify followers via push notification
    try {
      if (followerIds.length > 0) {
        const notificationPromises = followerIds.map(followerId => 
          notificationService.createNotification({
            recipient: new Types.ObjectId(followerId),
            sender: userId,
            type: isReel ? 'new_reel' : 'new_post',
            post: post._id as Types.ObjectId,
          })
        );
        Promise.allSettled(notificationPromises).catch(err => 
          logger.error('Failed to send follower notifications:', err)
        );
      }
    } catch (err) {
      logger.error('Error in notifying followers about new post:', err);
    }

    return formattedPost;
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
    const post = await postRepository.update(
      new Types.ObjectId(postId),
      userId,
      dto
    );
    if (!post) throw new Error('Post not found or not authorized');
    return this.formatPost(post, userId);
  }

  // ── Delete post ────────────────────────────────────────────────────────────

  async deletePost(postId: string, userId: Types.ObjectId): Promise<void> {
    const deleted = await postRepository.softDelete(
      new Types.ObjectId(postId),
      userId
    );
    if (!deleted) throw new Error('Post not found or not authorized');
  }

  // ── Like / Unlike post ─────────────────────────────────────────────────────

  async likePost(postId: string, userId: Types.ObjectId) {
    const { post, changed } = await postRepository.likePost(
      new Types.ObjectId(postId),
      userId
    );
    if (!post) throw new Error('Post not found');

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
    if (!post) throw new Error('Post not found');

    await cacheService.del([cacheKeys.post(postId), cacheKeys.stats(postId)]);

    return this.buildInteractionSummary(post, userId, { isLiked: false, changed });
  }

  // ── Bookmark / Unbookmark ──────────────────────────────────────────────────

  async bookmarkPost(postId: string, userId: Types.ObjectId) {
    const { post, changed } = await postRepository.bookmarkPost(
      new Types.ObjectId(postId),
      userId
    );
    if (!post) throw new Error('Post not found');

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
    if (!post) throw new Error('Post not found');

    await cacheService.del([cacheKeys.post(postId), cacheKeys.stats(postId)]);

    return this.buildInteractionSummary(post, userId, { isBookmarked: false, changed });
  }

  // ── Not Interested ─────────────────────────────────────────────────────────

  async notInterested(postId: string, userId: Types.ObjectId) {
    const success = await postRepository.notInterested(
      new Types.ObjectId(postId),
      userId
    );
    if (!success) throw new Error('Post not found or already marked as not interested');

    return { success: true };
  }

  // ── Report ─────────────────────────────────────────────────────────────────

  async reportPost(
     postId: string,
     userId: Types.ObjectId,
     data: { reason: string; description?: string }
   ) {
     const post = await postRepository.findById(new Types.ObjectId(postId));
     if (!post) throw new Error('Post not found');
 
     return reportService.createReport(userId, {
       targetType: post.isReel ? 'reel' : 'post',
       targetId: post._id.toString(),
       reason: data.reason,
       description: data.description,
     });
   }

  // ── Comment on post ────────────────────────────────────────────────────────

  async addComment(
    postId: string,
    userId: Types.ObjectId,
    text: string
  ): Promise<IPopulatedComment> {
    const post = await postRepository.findById(new Types.ObjectId(postId));
    if (!post) throw new Error('Post not found');
    if (!post.allowComments) throw new Error('Comments are disabled for this post');

    // Process hashtags and mentions first
    const hashtags = await hashtagService.syncText(text, 'comment');
    const mentionedUsers = await resolveMentionedUsers(text, userId);
    const mentionIds = mentionedUsers.map(m => m._id);

    const updatedPost = await postRepository.addComment(
      new Types.ObjectId(postId),
      { user: userId, text, likes: [], replies: [], isDeleted: false, hashtags, mentions: mentionIds } as Partial<IComment>
    );
    if (!updatedPost) throw new Error('Post not found');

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

    const post = await postRepository.findById(new Types.ObjectId(postId));
    if (!post) throw new Error('Post not found');
    if (!post.allowComments) throw new Error('Comments are disabled for this post');

    const updatedPost = await postRepository.addReply(
      new Types.ObjectId(postId),
      new Types.ObjectId(commentId),
      replyData
    );
    if (!updatedPost) throw new Error('Post or comment not found');

    const comment = updatedPost.comments.find(
      (c) => c._id.toString() === commentId
    );
    if (!comment) throw new Error('Comment not found');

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
    if (!post) throw new Error('Comment not found or not authorized');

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
    if (!post) throw new Error('Reply not found or not authorized');

    await cacheService.del([cacheKeys.post(postId), cacheKeys.stats(postId)]);
  }

  // ── Like / Unlike comment ──────────────────────────────────────────────────

  async likeComment(postId: string, commentId: string, userId: Types.ObjectId) {
    const post = await postRepository.likeComment(
      new Types.ObjectId(postId),
      new Types.ObjectId(commentId),
      userId
    );
    if (!post) throw new Error('Post or comment not found');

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
    if (!post) throw new Error('Post or comment not found');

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
    if (!post) throw new Error('Post, comment or reply not found');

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
    if (!post) throw new Error('Post, comment or reply not found');

    const comment = post.comments.find((c) => c._id.toString() === commentId);
    const reply   = comment?.replies.find((r) => r._id.toString() === replyId);
    return { likesCount: reply?.likes.length ?? 0, isLiked: false };
  }

  // ── Stats Endpoint ──────────────────────────────────────────────────────────

  async getPostStats(postId: string, requestingUserId: Types.ObjectId) {
    return cacheService.getOrSet(
      cacheKeys.stats(postId),
      async () => {
        const stats = await postRepository.getStatsById(
          new Types.ObjectId(postId),
          requestingUserId
        );
        if (!stats) throw new Error('Post not found');
        return stats;
      },
      10
    );
  }

  async getBatchStats(rawIds: string[], requestingUserId: Types.ObjectId) {
    if (!rawIds || rawIds.length === 0) {
      throw new Error('At least one post id is required');
    }
    if (rawIds.length > 50) {
      throw new Error('Too many ids (max 50)');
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

    return postRepository.getStatsByIds(validObjectIds, requestingUserId);
  }
}

export const postService = new PostService();
