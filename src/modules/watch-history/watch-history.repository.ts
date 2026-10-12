import { User } from '../auth/auth.schema';
import Post from '../posts/posts.schema';
import { IWatchHistoryItem } from '../auth/auth.interface';
import { Types } from 'mongoose';
import { WatchHistoryResponseItem } from './watch-history.types';
import { buildMediaContract } from '../posts/media-contract';

const formatWatchHistoryPost = (post: any) => {
  const mediaAsset = buildMediaContract(post);

  return {
    _id: post._id,
    user: post.user,
    mediaType: post.mediaType,
    mediaUrl: post.mediaUrl,
    mediaThumbnail: post.mediaThumbnail,
    thumbnails: post.thumbnails || {},
    media: post.media || [],
    views: post.views || 0,
    thumbnail: mediaAsset.thumbnailUrl,
    previewUrl: post.previewUrl,
    mediaAsset,
    text: post.text || '',
    background: post.background,
  };
};

export const getWatchHistory = async (
  userId: string, 
  limit: number = 50, 
  offset: number = 0
): Promise<WatchHistoryResponseItem[]> => {
  const user = await User.findById(userId, {
    watchHistory: { $slice: [offset, limit] }
  });
  
  if (!user || !(user.watchHistory || []).length) return [];
  
  // Extract post IDs to fetch
  const postIds = (user.watchHistory || []).map(item => item.postId);
  
  // Fetch posts
  const posts = await Post.find({ _id: { $in: postIds } })
    .select('_id mediaType mediaUrl originalMediaUrl playbackUrl playbackKey storageKey mediaThumbnail mediaDuration mediaProcessingStatus mediaVariants media thumbnails views user previewUrl text background')
    .populate('user', '_id fullName username profilePhoto');
  
  // Create map for quick lookup with formatted post
  const postMap = new Map(
    posts.map(post => [post._id.toString(), formatWatchHistoryPost(post)])
  );
  
  // Merge watch history with post data
  const historyWithPosts = (user.watchHistory || []).map(item => ({
    _id: item._id,
    postId: item.postId,
    watchedAt: item.watchedAt,
    progress: item.progress,
    post: postMap.get(item.postId.toString()) || undefined
  }));
  
  return historyWithPosts;
};

export const addToWatchHistory = async (
  userId: string,
  postId: string,
  progress: number = 0,
  watchedSeconds?: number,
  completed?: boolean
): Promise<IWatchHistoryItem> => {
  const existingUser = await User.findOne({
    _id: userId,
    'watchHistory.postId': new Types.ObjectId(postId)
  });

  if (existingUser) {
    // Update existing entry
    const user = await User.findOneAndUpdate(
      { _id: userId, 'watchHistory.postId': new Types.ObjectId(postId) },
      {
        $set: {
          'watchHistory.$.watchedAt': new Date(),
          'watchHistory.$.progress': progress
        }
      },
      { returnDocument: 'after' }
    );
    if (!user) throw new Error('User not found');
    const item = (user.watchHistory || []).find(
      h => h.postId.toString() === postId
    );
    if (!item) throw new Error('Watch history item not found');

    // Accumulate watch time and completion signals on Post for ranking
    if (watchedSeconds || completed) {
      const postUpdate: Record<string, any> = {};
      if (watchedSeconds && watchedSeconds > 0) {
        postUpdate.$inc = { totalWatchTimeSeconds: Math.round(watchedSeconds) };
      }
      if (completed) {
        postUpdate.$inc = { ...postUpdate.$inc, completedViews: 1 };
      }
      if (Object.keys(postUpdate).length > 0) {
        await Post.updateOne({ _id: new Types.ObjectId(postId) }, postUpdate);
      }
    }

    return item;
  } else {
    // Add new entry
    const newItem = {
      _id: new Types.ObjectId(),
      postId: new Types.ObjectId(postId),
      watchedAt: new Date(),
      progress: progress
    };
    const user = await User.findByIdAndUpdate(
      userId,
      { $push: { watchHistory: { $each: [newItem], $position: 0 } } },
      { returnDocument: 'after' }
    );
    if (!user) throw new Error('User not found');

    // Record first-time watch time and completion signals on Post for ranking
    if (watchedSeconds || completed) {
      const postUpdate: Record<string, any> = {};
      if (watchedSeconds && watchedSeconds > 0) {
        postUpdate.$inc = { totalWatchTimeSeconds: Math.round(watchedSeconds) };
      }
      if (completed) {
        postUpdate.$inc = { ...postUpdate.$inc, completedViews: 1 };
      }
      if (Object.keys(postUpdate).length > 0) {
        await Post.updateOne({ _id: new Types.ObjectId(postId) }, postUpdate);
      }
    }

    return (user.watchHistory || [])[0];
  }
};

export const removeFromWatchHistory = async (
  userId: string, 
  historyItemId: string
): Promise<boolean> => {
  const result = await User.updateOne(
    { _id: userId },
    { $pull: { watchHistory: { _id: new Types.ObjectId(historyItemId) } } }
  );
  return result.modifiedCount > 0;
};

export const clearWatchHistory = async (userId: string): Promise<boolean> => {
  const result = await User.updateOne(
    { _id: userId },
    { $set: { watchHistory: [] } }
  );
  return result.modifiedCount > 0;
};
