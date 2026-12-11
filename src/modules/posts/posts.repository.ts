import { Types } from 'mongoose';
import Post from './posts.schema';
import { IPost, IComment, IReply } from './posts.interface';
import { FeedQueryDto } from './posts.types';
import { HlsProcessingResult } from '../../shared/services/hls.service';
import { cacheKeys, cacheService } from '../../shared/services/cache.service';
import { normalizeMediaDuration } from '../../shared/utils/media-duration';

// Fields to populate on the post owner and comment/reply authors
const USER_SELECT = '_id username fullName profilePhoto';

export class PostRepository {
  // ── Post lists ─────────────────────────────────────────────────────────────

  async getUserPosts(
    userId: Types.ObjectId,
    query: FeedQueryDto
  ) {
    const limit = Number(query.limit) || 10;

    const baseFilter: Record<string, unknown> = {
      user: userId,
      isDeleted: false,
    };

    if (query.cursor) {
      baseFilter._id = { $lt: new Types.ObjectId(query.cursor) };
    }

    const posts = await Post.find(baseFilter)
      .populate('user', USER_SELECT)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .lean();

    const hasNextPage = posts.length > limit;
    const paginatedPosts = hasNextPage ? posts.slice(0, -1) : posts;
    const nextCursor = hasNextPage ? paginatedPosts[paginatedPosts.length - 1]._id.toString() : null;

    return {
      posts: paginatedPosts,
      nextCursor,
      hasNextPage,
    };
  }

  async getBookmarkedPosts(
    userId: Types.ObjectId,
    query: FeedQueryDto
  ) {
    const limit = Number(query.limit) || 10;

    const baseFilter: Record<string, unknown> = {
      bookmarks: userId,
      isDeleted: false,
    };

    if (query.cursor) {
      baseFilter._id = { $lt: new Types.ObjectId(query.cursor) };
    }

    const posts = await Post.find(baseFilter)
      .populate('user', USER_SELECT)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .lean();

    const hasNextPage = posts.length > limit;
    const paginatedPosts = hasNextPage ? posts.slice(0, -1) : posts;
    const nextCursor = hasNextPage ? paginatedPosts[paginatedPosts.length - 1]._id.toString() : null;

    return {
      posts: paginatedPosts,
      nextCursor,
      hasNextPage,
    };
  }

  async getLikedPosts(
    userId: Types.ObjectId,
    query: FeedQueryDto
  ) {
    const limit = Number(query.limit) || 10;

    const baseFilter: Record<string, unknown> = {
      likes: userId,
      isDeleted: false,
    };

    if (query.cursor) {
      baseFilter._id = { $lt: new Types.ObjectId(query.cursor) };
    }

    const posts = await Post.find(baseFilter)
      .populate('user', USER_SELECT)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .lean();

    const hasNextPage = posts.length > limit;
    const paginatedPosts = hasNextPage ? posts.slice(0, -1) : posts;
    const nextCursor = hasNextPage ? paginatedPosts[paginatedPosts.length - 1]._id.toString() : null;

    return {
      posts: paginatedPosts,
      nextCursor,
      hasNextPage,
    };
  }

  async getTotalLikes(userId: Types.ObjectId): Promise<number> {
    const result = await Post.aggregate([
      { $match: { user: userId, isDeleted: false } },
      { $project: { likesCount: { $size: { $ifNull: ['$likes', []] } } } },
      { $group: { _id: null, totalLikes: { $sum: '$likesCount' } } },
    ]);
    return result.length > 0 ? result[0].totalLikes : 0;
  }

  // ── Single post (with comments) ────────────────────────────────────────────

  async findById(postId: Types.ObjectId): Promise<IPost | null> {
    return Post.findOne({ _id: postId, isDeleted: false })
      .populate('user', USER_SELECT)
      .populate('comments.user', USER_SELECT)
      .populate('comments.replies.user', USER_SELECT)
      .populate('comments.replies.mentionedUser', USER_SELECT);
  }

  async incrementViews(postId: Types.ObjectId, userId: Types.ObjectId): Promise<number> {
    const post = await Post.findOneAndUpdate(
      {
        _id: postId,
        user: { $ne: userId },
      },
      {
        $inc: { views: 1 }
      },
      { returnDocument: 'after' }
    ).select('views');

    if (post) return post.views;

    const currentPost = await Post.findById(postId).select('views');
    return currentPost?.views || 0;
  }

  async incrementViewsBy(postId: Types.ObjectId, amount: number): Promise<number> {
    const post = await Post.findOneAndUpdate(
      { _id: postId, isDeleted: false },
      { $inc: { views: amount } },
      { returnDocument: 'after' }
    ).select('views');

    return post?.views || 0;
  }

  async getViewCount(postId: Types.ObjectId): Promise<number> {
    const post = await Post.findOne({ _id: postId, isDeleted: false }).select('views');
    return post?.views || 0;
  }

  // ── Create ─────────────────────────────────────────────────────────────────

  async create(data: Partial<IPost>): Promise<IPost> {
    const post = new Post(data);
    return post.save();
  }

  async markProcessing(postId: string, status: IPost['mediaProcessingStatus']): Promise<void> {
    await Post.updateOne(
      { _id: new Types.ObjectId(postId), isDeleted: false },
      {
        $set: {
          mediaProcessingStatus: status,
          'media.0.processingStatus': status,
        },
      }
    );

    await cacheService.del([cacheKeys.post(postId)]);
  }

  async markProcessingFailed(postId: string): Promise<void> {
    await Post.updateOne(
      { _id: new Types.ObjectId(postId), isDeleted: false },
      {
        $set: {
          mediaProcessingStatus: 'failed',
          'media.0.processingStatus': 'failed',
        },
      }
    );

    await cacheService.del([cacheKeys.post(postId)]);
  }

  /**
   * Reserve one bounded post-level retry cycle. The conditional update keeps
   * concurrent workers from scheduling duplicate recovery jobs.
   */
  async queueAutomaticMediaRetry(postId: string, maxRetryCycles: number): Promise<number | null> {
    const post = await Post.findOneAndUpdate(
      {
        _id: new Types.ObjectId(postId),
        isDeleted: false,
        mediaProcessingStatus: { $in: ['processing', 'queued', 'failed'] },
        $expr: { $lt: [{ $ifNull: ['$mediaRetryCount', 0] }, maxRetryCycles] },
      },
      {
        $inc: { mediaRetryCount: 1 },
        $set: {
          mediaProcessingStatus: 'queued',
          'media.0.processingStatus': 'queued',
        },
      },
      { returnDocument: 'after' }
    ).select('mediaRetryCount');

    if (!post) return null;
    await cacheService.del([cacheKeys.post(postId)]);
    return post.mediaRetryCount ?? null;
  }

  async findFailedVideosForAutomaticRetry(maxRetryCycles: number, limit: number): Promise<IPost[]> {
    return Post.find({
      isDeleted: false,
      mediaType: 'video',
      mediaProcessingStatus: 'failed',
      $expr: { $lt: [{ $ifNull: ['$mediaRetryCount', 0] }, maxRetryCycles] },
    })
      .sort({ updatedAt: 1, _id: 1 })
      .limit(Math.max(1, Math.min(limit, 100)))
      .lean() as unknown as IPost[];
  }

  async applyVideoProcessingResult(postId: string, result: HlsProcessingResult): Promise<IPost | null> {
    // First get current post to preserve original media URL
    const currentPost = await Post.findById(new Types.ObjectId(postId));
    const currentOriginalUrl = currentPost?.mediaUrl;
    const currentMediaOriginalUrl = currentPost?.media?.[0]?.url;
    const duration = normalizeMediaDuration(result.duration)
      ?? normalizeMediaDuration(currentPost?.mediaDuration)
      ?? normalizeMediaDuration(currentPost?.media?.[0]?.duration);

    const post = await Post.findOneAndUpdate(
      { _id: new Types.ObjectId(postId), isDeleted: false },
      {
        $set: {
          playbackUrl: result.playbackUrl,
          playbackKey: result.playbackKey,
          mediaUrl: result.playbackUrl,
          originalMediaUrl: currentOriginalUrl || currentMediaOriginalUrl || null, // Preserve original
          mediaThumbnail: result.thumbnailUrl,
          mediaDuration: duration,
          mediaProcessingStatus: 'ready',
          mediaVariants: result.variants,
          thumbnails: {
            small: result.thumbnailUrl?.replace('/large.webp', '/small.webp') || null,
            medium: result.thumbnailUrl?.replace('/large.webp', '/medium.webp') || null,
            large: result.thumbnailUrl,
          },
          previewUrl: result.previewUrl,
          'media.0.url': result.playbackUrl,
          'media.0.playbackUrl': result.playbackUrl,
          'media.0.playbackKey': result.playbackKey,
          'media.0.thumbnail': result.thumbnailUrl,
          'media.0.duration': duration,
          'media.0.processingStatus': 'ready',
          'media.0.variants': result.variants,
          'media.0.thumbnails': {
            small: result.thumbnailUrl?.replace('/large.webp', '/small.webp') || null,
            medium: result.thumbnailUrl?.replace('/large.webp', '/medium.webp') || null,
            large: result.thumbnailUrl,
          },
          'media.0.previewUrl': result.previewUrl,
          'media.0.originalUrl': currentMediaOriginalUrl || null, // Preserve original in media item
        },
      },
      { returnDocument: 'after' }
    ).populate('user', USER_SELECT);

    // Invalidate only this specific post's cached detail — feeds expire via TTL
    await cacheService.del([cacheKeys.post(postId)]);

    return post;
  }

  // ── Update ─────────────────────────────────────────────────────────────────

  async update(
    postId: Types.ObjectId,
    userId: Types.ObjectId,
    data: Partial<Pick<IPost, 'text' | 'visibility' | 'allowComments'>>
  ): Promise<IPost | null> {
    return Post.findOneAndUpdate(
      { _id: postId, user: userId, isDeleted: false },
      { $set: data },
      { returnDocument: 'after' }
    ).populate('user', USER_SELECT);
  }

  // ── Soft delete ────────────────────────────────────────────────────────────

  async softDelete(
    postId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<boolean> {
    const result = await Post.updateOne(
      { _id: postId, user: userId, isDeleted: false },
      { $set: { isDeleted: true } }
    );
    return result.modifiedCount > 0;
  }

  // ── Like / Unlike post ─────────────────────────────────────────────────────

  async likePost(
    postId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<{ post: IPost | null; changed: boolean }> {
    const post = await Post.findOneAndUpdate(
      { _id: postId, isDeleted: false, likes: { $ne: userId } },
      { $addToSet: { likes: userId } },
      { returnDocument: 'after' }
    );
    if (post) return { post, changed: true };

    return {
      post: await Post.findOne({ _id: postId, isDeleted: false }),
      changed: false,
    };
  }

  async unlikePost(
    postId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<{ post: IPost | null; changed: boolean }> {
    const post = await Post.findOneAndUpdate(
      { _id: postId, isDeleted: false, likes: userId },
      { $pull: { likes: userId } },
      { returnDocument: 'after' }
    );
    if (post) return { post, changed: true };

    return {
      post: await Post.findOne({ _id: postId, isDeleted: false }),
      changed: false,
    };
  }

  // ── Bookmark / Unbookmark ──────────────────────────────────────────────────

  async bookmarkPost(
    postId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<{ post: IPost | null; changed: boolean }> {
    const post = await Post.findOneAndUpdate(
      { _id: postId, isDeleted: false, bookmarks: { $ne: userId } },
      { $addToSet: { bookmarks: userId } },
      { returnDocument: 'after' }
    );
    if (post) return { post, changed: true };

    return {
      post: await Post.findOne({ _id: postId, isDeleted: false }),
      changed: false,
    };
  }

  async unbookmarkPost(
    postId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<{ post: IPost | null; changed: boolean }> {
    const post = await Post.findOneAndUpdate(
      { _id: postId, isDeleted: false, bookmarks: userId },
      { $pull: { bookmarks: userId } },
      { returnDocument: 'after' }
    );
    if (post) return { post, changed: true };

    return {
      post: await Post.findOne({ _id: postId, isDeleted: false }),
      changed: false,
    };
  }

  // ── Not Interested ──────────────────────────────────────────────────────────

  async notInterested(
    postId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<boolean> {
    const result = await Post.updateOne(
      { _id: postId, isDeleted: false },
      { $addToSet: { notInterestedBy: userId } }
    );
    return result.modifiedCount > 0;
  }

  // ── Comments ───────────────────────────────────────────────────────────────

  async addComment(
    postId: Types.ObjectId,
    comment: Partial<IComment>
  ): Promise<IPost | null> {
    return Post.findOneAndUpdate(
      { _id: postId, isDeleted: false },
      { $push: { comments: { $each: [comment], $position: 0 } } },
      { returnDocument: 'after' }
    )
      .populate('comments.user', USER_SELECT)
      .populate('comments.replies.user', USER_SELECT);
  }

  async deleteComment(
    postId: Types.ObjectId,
    commentId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<IPost | null> {
    return Post.findOneAndUpdate(
      {
        _id: postId,
        isDeleted: false,
        comments: {
          $elemMatch: {
            _id: commentId,
            user: userId,
          }
        }
      },
      { $set: { 'comments.$.isDeleted': true } },
      { returnDocument: 'after' }
    );
  }

  // ── Replies ────────────────────────────────────────────────────────────────

  async addReply(
    postId: Types.ObjectId,
    commentId: Types.ObjectId,
    reply: Partial<IReply>
  ): Promise<IPost | null> {
    return Post.findOneAndUpdate(
      {
        _id: postId,
        isDeleted: false,
        comments: {
          $elemMatch: {
            _id: commentId,
            isDeleted: false,
          }
        }
      },
      { $push: { 'comments.$.replies': reply } },
      { returnDocument: 'after' }
    )
      .populate('comments.user', USER_SELECT)
      .populate('comments.replies.user', USER_SELECT)
      .populate('comments.replies.mentionedUser', USER_SELECT);
  }

  async deleteReply(
    postId: Types.ObjectId,
    commentId: Types.ObjectId,
    replyId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<IPost | null> {
    return Post.findOneAndUpdate(
      {
        _id: postId,
        isDeleted: false,
        'comments._id': commentId,
      },
      {
        $set: {
          'comments.$[comment].replies.$[reply].isDeleted': true,
        },
      },
      {
        arrayFilters: [
          { 'comment._id': commentId },
          { 'reply._id': replyId, 'reply.user': userId },
        ],
        returnDocument: 'after',
      }
    );
  }

  // ── Like / Unlike comment ──────────────────────────────────────────────────

  async likeComment(
    postId: Types.ObjectId,
    commentId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<IPost | null> {
    return Post.findOneAndUpdate(
      { _id: postId, isDeleted: false, 'comments._id': commentId },
      { $addToSet: { 'comments.$.likes': userId } },
      { returnDocument: 'after' }
    );
  }

  async unlikeComment(
    postId: Types.ObjectId,
    commentId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<IPost | null> {
    return Post.findOneAndUpdate(
      { _id: postId, isDeleted: false, 'comments._id': commentId },
      { $pull: { 'comments.$.likes': userId } },
      { returnDocument: 'after' }
    );
  }

  // ── Like / Unlike reply ────────────────────────────────────────────────────

  async likeReply(
    postId: Types.ObjectId,
    commentId: Types.ObjectId,
    replyId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<IPost | null> {
    return Post.findOneAndUpdate(
      { _id: postId, isDeleted: false, 'comments._id': commentId },
      { $addToSet: { 'comments.$[comment].replies.$[reply].likes': userId } },
      {
        arrayFilters: [
          { 'comment._id': commentId },
          { 'reply._id': replyId },
        ],
        returnDocument: 'after',
      }
    );
  }

  async unlikeReply(
    postId: Types.ObjectId,
    commentId: Types.ObjectId,
    replyId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<IPost | null> {
    return Post.findOneAndUpdate(
      { _id: postId, isDeleted: false, 'comments._id': commentId },
      { $pull: { 'comments.$[comment].replies.$[reply].likes': userId } },
      {
        arrayFilters: [
          { 'comment._id': commentId },
          { 'reply._id': replyId },
        ],
        returnDocument: 'after',
      }
    );
  }

  // ── Stats Endpoint Queries ──────────────────────────────────────────────────

  async getStatsById(postId: Types.ObjectId, requestingUserId: Types.ObjectId) {
    const result = await Post.aggregate([
      { $match: { _id: postId, isDeleted: false } },
      {
        $project: {
          _id: 0,
          likesCount: { $size: { $ifNull: ['$likes', []] } },
          commentsCount: {
            $size: {
              $filter: {
                input: { $ifNull: ['$comments', []] },
                as: 'c',
                cond: { $eq: ['$$c.isDeleted', false] },
              },
            },
          },
          bookmarksCount: { $size: { $ifNull: ['$bookmarks', []] } },
          sharesCount: { $ifNull: ['$sharesCount', 0] },
          viewsCount: { $ifNull: ['$views', 0] },
          isLiked: { $in: [requestingUserId, { $ifNull: ['$likes', []] }] },
          isBookmarked: { $in: [requestingUserId, { $ifNull: ['$bookmarks', []] }] },
        },
      },
    ]);

    return result.length > 0 ? result[0] : null;
  }

  async getStatsByIds(postIds: Types.ObjectId[], requestingUserId: Types.ObjectId) {
    if (postIds.length === 0) return [];

    return Post.aggregate([
      { $match: { _id: { $in: postIds }, isDeleted: false } },
      {
        $project: {
          _id: 1,
          likesCount: { $size: { $ifNull: ['$likes', []] } },
          commentsCount: {
            $size: {
              $filter: {
                input: { $ifNull: ['$comments', []] },
                as: 'c',
                cond: { $eq: ['$$c.isDeleted', false] },
              },
            },
          },
          bookmarksCount: { $size: { $ifNull: ['$bookmarks', []] } },
          sharesCount: { $ifNull: ['$sharesCount', 0] },
          viewsCount: { $ifNull: ['$views', 0] },
          isLiked: { $in: [requestingUserId, { $ifNull: ['$likes', []] }] },
          isBookmarked: { $in: [requestingUserId, { $ifNull: ['$bookmarks', []] }] },
        },
      },
    ]);
  }
}

export const postRepository = new PostRepository();
