import { Types, PipelineStage } from 'mongoose';
import Post from './posts.schema';
import { IPost, IComment, IReply } from './posts.interface';
import { FeedQueryDto } from './posts.types';
import { HlsProcessingResult } from '../../shared/services/hls.service';
import { cacheKeys, cacheService } from '../../shared/services/cache.service';
import { Follow } from '../follow/follow.schema';
import { User } from '../auth/auth.schema';

// Fields to populate on the post owner and comment/reply authors
const USER_SELECT = '_id username fullName profilePhoto';
const FEED_CURSOR_PREFIX = 'feed';

const parseFeedCursor = (cursor?: string) => {
  if (!cursor) {
    return {
      seed: Math.floor(Math.random() * 1000000),
      offset: 0,
    };
  }

  const [prefix, rawSeed, rawOffset] = cursor.split(':');
  if (prefix !== FEED_CURSOR_PREFIX) {
    return {
      seed: Math.floor(Math.random() * 1000000),
      offset: 0,
    };
  }

  const seed = Number(rawSeed);
  const offset = Number(rawOffset);
  return {
    seed: Number.isFinite(seed) ? seed : Math.floor(Math.random() * 1000000),
    offset: Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0,
  };
};

const buildFeedCursor = (seed: number, offset: number) => `${FEED_CURSOR_PREFIX}:${seed}:${offset}`;

const seededRandomScore = (seed: number) => ({
  $divide: [
    {
      $mod: [
        { $add: [{ $toLong: '$createdAt' }, seed] },
        997,
      ],
    },
    997,
  ],
});

export class PostRepository {
  // ── Feed ───────────────────────────────────────────────────────────────────

  async getFeed(
    requestingUserId: Types.ObjectId,
    query: FeedQueryDto
  ) {
    const limit = Number(query.limit) || 10;
    const reelsOnly = String(query.reelsOnly) === 'true';
    const { seed, offset } = parseFeedCursor(query.cursor);

    // Step 1: Get user's following list and interests
    const [followingDocs, currentUser] = await Promise.all([
      Follow.find({ follower: requestingUserId }).select('following'),
      User.findById(requestingUserId).select('interests')
    ]);
    const followingIds = followingDocs.map(f => f.following);
    const userInterests = currentUser?.interests || [];

    // Step 2: Build base filter (Unified Home content: Text, Image, Video)
    const baseFilter: Record<string, unknown> = {
      isDeleted: false,
      visibility: { $in: ['public', 'friends'] },
      notInterestedBy: { $ne: requestingUserId },
      mediaProcessingStatus: { $in: ['ready', 'none'] },
    };

    if (reelsOnly) {
      baseFilter.mediaType = 'video';
      baseFilter.mediaProcessingStatus = 'ready';
    }

    // Step 3: Create aggregation pipeline that includes both viewed and unviewed posts
    const pipeline: PipelineStage[] = [
      { $match: baseFilter },
      {
        $addFields: {
          // 1. Follow score: Boost posts from people the user follows
          followScore: {
            $cond: {
              if: { $in: ['$user', followingIds as any] },
              then: 50,
              else: 10
            }
          },
          // 2. Engagement score: Likes, views, comments, bookmarks
          engagementScore: {
            $add: [
              { $multiply: [{ $size: { $ifNull: ['$likes', []] } }, 2] },
              { $multiply: ['$views', 0.5] },
              { $multiply: [{ $size: { $ifNull: ['$comments', []] } }, 3] },
              { $multiply: [{ $size: { $ifNull: ['$bookmarks', []] } }, 4] }
            ]
          },
          // 3. Recency score: Newer posts get higher score
          recencyScore: {
            $divide: [
              1,
              {
                $add: [
                  { $divide: [{ $subtract: [new Date(), '$createdAt'] }, 3600000] }, // Hours since creation
                  1
                ]
              }
            ]
          },
          // 4. Interest score: Match post hashtags with user interests
          interestScore: {
            $multiply: [
              { $size: { $setIntersection: [{ $ifNull: ['$hashtags', []] }, userInterests] } },
              15
            ]
          },
          // 5. Viewed penalty: Penalize already viewed posts, but still include them
          viewedPenalty: {
            $cond: {
              if: { $in: [requestingUserId, { $ifNull: ['$viewedBy', []] }] },
              then: -20,
              else: 0
            }
          },
          // 6. Random factor: Add some randomness for variety
          randomFactor: seededRandomScore(seed)
        }
      },
      {
        $addFields: {
          totalScore: {
            $add: [
              '$followScore',
              '$engagementScore',
              { $multiply: ['$recencyScore', 100] },
              '$interestScore',
              '$viewedPenalty',
              { $multiply: ['$randomFactor', 10] }
            ]
          }
        }
      },
      { $sort: { totalScore: -1, _id: -1 } },
      { $skip: offset },
      { $limit: limit + 1 },
      { $lookup: { from: 'users', localField: 'user', foreignField: '_id', as: 'user' } },
      { $unwind: '$user' },
      { $project: { followScore: 0, engagementScore: 0, recencyScore: 0, interestScore: 0, viewedPenalty: 0, randomFactor: 0, totalScore: 0 } }
    ];

    const posts = await Post.aggregate(pipeline);

    // Project user fields correctly
    const formattedPosts = posts.map(post => ({
      ...post,
      user: {
        _id: post.user._id,
        username: post.user.username,
        fullName: post.user.fullName,
        profilePhoto: post.user.profilePhoto
      }
    }));

    const hasNextPage = formattedPosts.length > limit;
    const paginatedPosts = hasNextPage ? formattedPosts.slice(0, -1) : formattedPosts;
    const nextCursor = hasNextPage ? buildFeedCursor(seed, offset + paginatedPosts.length) : null;

    const preloadVideos: any[] = [];
    if (reelsOnly && paginatedPosts.length > 0) {
      // For reels, preload next 2 videos
      const preloadPipeline: PipelineStage[] = [
        { $match: baseFilter },
        {
          $addFields: {
            randomFactor: seededRandomScore(seed)
          }
        },
        { $sort: { randomFactor: -1, _id: -1 } },
        { $skip: offset + paginatedPosts.length },
        { $limit: 2 },
        { $lookup: { from: 'users', localField: 'user', foreignField: '_id', as: 'user' } },
        { $unwind: '$user' }
      ];
      const preloadPosts = await Post.aggregate(preloadPipeline);
      preloadVideos.push(...preloadPosts);
    }

    return {
      posts: paginatedPosts,
      nextCursor,
      hasNextPage,
      currentVideo: paginatedPosts[0] || null,
      preloadVideos,
    };
  }

  async getGlobalFeed(
    requestingUserId: Types.ObjectId,
    type: 'trending' | 'recommended' | 'new',
    query: FeedQueryDto
  ) {
    const limit = Number(query.limit) || 20;
    const { seed, offset } = parseFeedCursor(query.cursor);
    const isDummyUser = requestingUserId.toString() === '000000000000000000000000';

    // Step 1: Get user's following list and interests if not dummy
    let followingIds: Types.ObjectId[] = [];
    let userInterests: string[] = [];
    if (!isDummyUser) {
      const [followingDocs, currentUser] = await Promise.all([
        Follow.find({ follower: requestingUserId }).select('following'),
        User.findById(requestingUserId).select('interests')
      ]);
      followingIds = followingDocs.map(f => f.following);
      userInterests = currentUser?.interests || [];
    }

    // Step 2: Build base filter
    const baseFilter: Record<string, unknown> = {
      isDeleted: false,
      visibility: 'public',
      isReel: true,
      mediaType: 'video',
      mediaProcessingStatus: 'ready'
    };
    if (!isDummyUser) {
      baseFilter.notInterestedBy = { $ne: requestingUserId };
    }
    // Step 3: Use aggregation pipeline to calculate scores and sort
    let sortStage: any;
    if (type === 'new') {
      sortStage = { _id: -1 };
    } else if (type === 'trending') {
      sortStage = { views: -1, _id: -1 };
    } else {
      // 'recommended' - use our smart scoring
      sortStage = { totalScore: -1, _id: -1 };
    }

    const pipeline: PipelineStage[] = [
      { $match: baseFilter },
      {
        $addFields: {
          // 1. Follow score: Boost posts from people the user follows if not dummy
          followScore: isDummyUser ? 10 : {
            $cond: {
              if: { $in: ['$user', followingIds as any] },
              then: 50,
              else: 10
            }
          },
          // 2. Engagement score: Likes, views, comments, bookmarks
          engagementScore: {
            $add: [
              { $multiply: [{ $size: { $ifNull: ['$likes', []] } }, 2] },
              { $multiply: ['$views', 0.5] },
              { $multiply: [{ $size: { $ifNull: ['$comments', []] } }, 3] },
              { $multiply: [{ $size: { $ifNull: ['$bookmarks', []] } }, 4] }
            ]
          },
          // 3. Recency score: Newer posts get higher score
          recencyScore: {
            $divide: [
              1,
              {
                $add: [
                  { $divide: [{ $subtract: [new Date(), '$createdAt'] }, 3600000] }, // Hours since creation
                  1
                ]
              }
            ]
          },
          // 4. Interest score: Match post hashtags with user interests if not dummy
          interestScore: isDummyUser ? 0 : {
            $multiply: [
              { $size: { $setIntersection: [{ $ifNull: ['$hashtags', []] }, userInterests] } },
              15
            ]
          },
          // 5. Viewed penalty: Penalize already viewed posts if not dummy
          viewedPenalty: isDummyUser ? 0 : {
            $cond: {
              if: { $in: [requestingUserId, { $ifNull: ['$viewedBy', []] }] },
              then: -20,
              else: 0
            }
          },
          // 6. Random factor: Add some randomness for variety
          randomFactor: seededRandomScore(seed)
        }
      },
      {
        $addFields: {
          totalScore: {
            $add: [
              '$followScore',
              '$engagementScore',
              { $multiply: ['$recencyScore', 100] },
              '$interestScore',
              '$viewedPenalty',
              { $multiply: ['$randomFactor', 10] }
            ]
          }
        }
      },
      { $sort: sortStage },
      { $skip: offset },
      { $limit: limit + 1 },
      { $lookup: { from: 'users', localField: 'user', foreignField: '_id', as: 'user' } },
      { $unwind: '$user' },
      { $project: { followScore: 0, engagementScore: 0, recencyScore: 0, interestScore: 0, viewedPenalty: 0, randomFactor: 0, totalScore: 0 } }
    ];

    const posts = await Post.aggregate(pipeline);

    // Project user fields correctly
    const formattedPosts = posts.map(post => ({
      ...post,
      user: {
        _id: post.user._id,
        username: post.user.username,
        fullName: post.user.fullName,
        profilePhoto: post.user.profilePhoto
      }
    }));

    const hasNextPage = formattedPosts.length > limit;
    const paginatedPosts = hasNextPage ? formattedPosts.slice(0, -1) : formattedPosts;
    const nextCursor = hasNextPage ? buildFeedCursor(seed, offset + paginatedPosts.length) : null;

    const preloadVideos: any[] = [];

    return {
      posts: paginatedPosts,
      nextCursor,
      hasNextPage,
      currentVideo: paginatedPosts[0] || null,
      preloadVideos,
    };
  }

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
    // First get current post to preserve original media URL
    const currentPost = await Post.findById(new Types.ObjectId(postId));
    const currentOriginalUrl = currentPost?.mediaUrl;
    const currentMediaOriginalUrl = currentPost?.media?.[0]?.url;

    const post = await Post.findOneAndUpdate(
      { _id: new Types.ObjectId(postId), isDeleted: false },
      {
        $set: {
          playbackUrl: result.playbackUrl,
          playbackKey: result.playbackKey,
          mediaUrl: result.playbackUrl,
          originalMediaUrl: currentOriginalUrl || currentMediaOriginalUrl || null, // Preserve original
          mediaThumbnail: result.thumbnailUrl,
          mediaDuration: result.duration,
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
          'media.0.duration': result.duration,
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
