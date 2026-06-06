import { Types } from 'mongoose';
import Post from './posts.schema';
import { IPost, IComment, IReply } from './posts.interface';
import { FeedQueryDto } from './posts.types';
import { HlsProcessingResult } from '../../shared/services/hls.service';
import { cacheKeys, cacheService } from '../../shared/services/cache.service';

// Fields to populate on the post owner and comment/reply authors
const USER_SELECT = '_id username fullName profilePhoto';

export class PostRepository {
  // ── Feed ───────────────────────────────────────────────────────────────────

  async getFeed(
    requestingUserId: Types.ObjectId,
    query: FeedQueryDto
  ) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const reelsOnly = String(query.reelsOnly) === 'true';

    const skip = Number.isFinite(Number(query.cursor)) ? Number(query.cursor) : (page - 1) * limit;

    const baseFilter: Record<string, unknown> = {
      isDeleted: false,
      visibility: { $in: ['public', 'friends'] },
      notInterestedBy: { $ne: requestingUserId },
    };

    if (reelsOnly) {
      baseFilter.isReel = true;
      baseFilter.mediaType = 'video';
      baseFilter.mediaProcessingStatus = 'ready';
    } else {
      // Return normal posts (not reels)
      baseFilter.isReel = { $ne: true };
    }

    const [posts, total] = await Promise.all([
      Post.find(baseFilter)
        .populate('user', USER_SELECT)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Post.countDocuments(baseFilter),
    ]);

    return { posts, total };
  }

  async getGlobalFeed(
    type: 'trending' | 'recommended' | 'new',
    query: FeedQueryDto
  ) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;
    const skip = Number.isFinite(Number(query.cursor)) ? Number(query.cursor) : (page - 1) * limit;

    const baseFilter: Record<string, unknown> = {
      isDeleted: false,
      visibility: 'public',
      isReel: true,
      mediaType: 'video',
      mediaProcessingStatus: 'ready',
    };

    const sort: Record<string, 1 | -1> =
      type === 'trending'
        ? { views: -1, createdAt: -1 }
        : type === 'recommended'
          ? { createdAt: -1, views: -1 }
          : { createdAt: -1 };

    const [posts, total] = await Promise.all([
      Post.find(baseFilter)
        .populate('user', USER_SELECT)
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
      Post.countDocuments(baseFilter),
    ]);

    return { posts, total };
  }

  async getUserPosts(
    userId: Types.ObjectId,
    query: FeedQueryDto
  ) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;

    const skip = (page - 1) * limit;

    const baseFilter: Record<string, unknown> = {
      user: userId,
      isDeleted: false,
    };

    const [posts, total] = await Promise.all([
      Post.find(baseFilter)
        .populate('user', USER_SELECT)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Post.countDocuments(baseFilter),
    ]);

    return { posts, total };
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
        viewedBy: { $ne: userId }
      }, 
      { 
        $addToSet: { viewedBy: userId },
        $inc: { views: 1 } 
      },
      { returnDocument: 'after' }
    ).select('views');

    if (post) return post.views;
    
    // If update didn't happen (author view or repeat view), return current count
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

  async applyVideoProcessingResult(postId: string, result: HlsProcessingResult): Promise<IPost | null> {
    const post = await Post.findOneAndUpdate(
      { _id: new Types.ObjectId(postId), isDeleted: false },
      {
        $set: {
          playbackUrl: result.playbackUrl,
          playbackKey: result.playbackKey,
          mediaUrl: result.playbackUrl,
          mediaThumbnail: result.thumbnailUrl,
          mediaProcessingStatus: 'ready',
          mediaVariants: result.variants,
          thumbnails: {
            small: result.thumbnailUrl?.replace('/large.webp', '/small.webp') || null,
            medium: result.thumbnailUrl?.replace('/large.webp', '/medium.webp') || null,
            large: result.thumbnailUrl,
          },
          'media.0.url': result.playbackUrl,
          'media.0.playbackUrl': result.playbackUrl,
          'media.0.playbackKey': result.playbackKey,
          'media.0.thumbnail': result.thumbnailUrl,
          'media.0.processingStatus': 'ready',
          'media.0.variants': result.variants,
          'media.0.thumbnails': {
            small: result.thumbnailUrl?.replace('/large.webp', '/small.webp') || null,
            medium: result.thumbnailUrl?.replace('/large.webp', '/medium.webp') || null,
            large: result.thumbnailUrl,
          },
        },
      },
      { returnDocument: 'after' }
    ).populate('user', USER_SELECT);

    await Promise.all([
      cacheService.del([cacheKeys.post(postId)]),
      cacheService.delPattern('feed:v2:*'),
    ]);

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
  ): Promise<IPost | null> {
    return Post.findOneAndUpdate(
      { _id: postId, isDeleted: false },
      { $addToSet: { likes: userId } },
      { returnDocument: 'after' }
    );
  }

  async unlikePost(
    postId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<IPost | null> {
    return Post.findOneAndUpdate(
      { _id: postId, isDeleted: false },
      { $pull: { likes: userId } },
      { returnDocument: 'after' }
    );
  }

  // ── Bookmark / Unbookmark ──────────────────────────────────────────────────

  async bookmarkPost(
    postId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<IPost | null> {
    return Post.findOneAndUpdate(
      { _id: postId, isDeleted: false },
      { $addToSet: { bookmarks: userId } },
      { returnDocument: 'after' }
    );
  }

  async unbookmarkPost(
    postId: Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<IPost | null> {
    return Post.findOneAndUpdate(
      { _id: postId, isDeleted: false },
      { $pull: { bookmarks: userId } },
      { returnDocument: 'after' }
    );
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
}

export const postRepository = new PostRepository();
