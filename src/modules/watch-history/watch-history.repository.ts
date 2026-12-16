import mongoose, { Types } from 'mongoose';
import { User } from '../auth/auth.schema';
import { IWatchHistoryItem } from '../auth/auth.interface';
import Post from '../posts/posts.schema';
import { WatchHistoryResponseItem, AddToWatchHistoryDTO } from './watch-history.types';
import { WatchHistoryItem, WatchHistoryEvent } from './watch-history.schema';
import { publicPost } from '../../shared/services/public-post';
import { visiblePostIds } from '../../shared/services/audience.service';
import { NotFoundError } from '../../shared/errors/app-error';

// Additive copy on first history access. Taking the marker inside the transaction
// serializes concurrent conversions. It commits only after verifying parity.
export async function migrateWatchHistory(userId: string) {
  const filter = { _id: userId, deletedAt: null, watchHistoryMigrated: { $ne: true }, 'watchHistory.0': { $exists: true } };
  if (!await User.exists(filter)) return;
  await mongoose.connection.transaction(async session => {
    const legacy = await User.findOneAndUpdate(filter, { $set: { watchHistoryMigrated: true } },
      { returnDocument: 'before', projection: { watchHistory: 1 }, session }).lean();
    if (!legacy?.watchHistory?.length) return;
    const latest = new Map<string, IWatchHistoryItem>();
    for (const row of legacy.watchHistory) {
      const old = latest.get(String(row.postId));
      if (!old || row.watchedAt > old.watchedAt) latest.set(String(row.postId), row);
    }
    const items = [...latest.values()];
    for (let i = 0; i < items.length; i += 250) {
      await WatchHistoryItem.bulkWrite(items.slice(i, i + 250).map(row => ({
        updateOne: {
          filter: { userId: new Types.ObjectId(userId), postId: row.postId },
          update: { $setOnInsert: { ...row, watchedAt: row.watchedAt || new Date(0) } }, upsert: true,
        },
      })), { session });
    }
    const copied = await WatchHistoryItem.countDocuments({ userId, postId: { $in: items.map(row => row.postId) } }).session(session);
    if (copied !== latest.size) throw new Error("Watch history migration failed the distinct post ID check");
  });
}

const fields = '_id postId watchedAt progress';
const order = { watchedAt: -1, _id: -1 } as const;
export async function recentPostIds(userId: Types.ObjectId, limit: number) {
  const rows = await WatchHistoryItem.find({ userId }).select('postId').sort(order).limit(limit).lean();
  return rows.map(item => String(item.postId));
}

export const getWatchHistory = async (
  userId: string, limit = 50, offset = 0
): Promise<WatchHistoryResponseItem[]> => {
  await migrateWatchHistory(userId);
  const history = await WatchHistoryItem.find({ userId }).select(fields).sort(order)
    .skip(Math.max(0, offset || 0)).limit(Math.min(100, Math.max(1, limit || 50))).lean();
  const allowed = await visiblePostIds(userId, history.map(item => String(item.postId)));
  if (!allowed.size) return [];
  const posts = await Post.find({ _id: { $in: [...allowed] }, isDeleted: false })
    .select('_id mediaType mediaUrl playbackUrl mediaThumbnail mediaDuration mediaProcessingStatus mediaVariants media thumbnails views user previewUrl text background')
    .populate('user', '_id fullName username profilePhoto').lean();
  const postMap = new Map(posts.map(post => [String(post._id), publicPost(post, userId)]));
  return history.filter(row => postMap.has(String(row.postId))).map(row => ({
    ...row, post: postMap.get(String(row.postId)),
  }));
};

export const addToWatchHistory = async (userId: string, data: AddToWatchHistoryDTO) => {
  await migrateWatchHistory(userId);
  const { postId, progress = 0, eventId, watchedSeconds = 0, completed } = data;
  const key = { userId, postId };
  const record = () => mongoose.connection.transaction(async session => {
    if (!await User.exists({ _id: userId, deletedAt: null }).session(session)) throw new NotFoundError();
    if (eventId) {
      const receipt = await WatchHistoryEvent.updateOne({ userId, eventId },
        { $setOnInsert: { createdAt: new Date() } }, { upsert: true, session });
      if (!receipt.upsertedCount) return WatchHistoryItem.findOne(key).select(fields).session(session).lean();
    }
    const item = await WatchHistoryItem.findOneAndUpdate(key, { $set: { progress, watchedAt: new Date() } },
      { upsert: true, returnDocument: 'after', projection: fields, session }).lean();
    if (watchedSeconds > 0 || completed) {
      const updated = await Post.updateOne({ _id: postId, isDeleted: false }, { $inc: {
        ...(watchedSeconds > 0 && { totalWatchTimeSeconds: watchedSeconds }),
        ...(completed && { completedViews: 1 }),
      } }, { session });
      if (!updated.matchedCount) throw new NotFoundError('Post unavailable');
    }
    return item;
  });
  try {
    return await record();
  } catch (error: any) {
    // Two first writes can race on a unique upsert. Re-read the winning
    // receipt in a fresh transaction, rather than applying its counters twice.
    if (error?.code !== 11000) throw error;
    return record();
  }
};

export const removeFromWatchHistory = async (userId: string, historyItemId: string) => {
  await migrateWatchHistory(userId);
  return mongoose.connection.transaction(async session => {
    const item = await WatchHistoryItem.findOneAndDelete({ userId, _id: historyItemId }, { session }).lean();
    let postId = item?.postId;
    if (!postId) {
      // A client may still hold a pre-conversion ID for an older duplicate.
      const legacy = await User.findOne({ _id: userId, 'watchHistory._id': historyItemId },
        { 'watchHistory.$': 1 }).session(session).lean();
      postId = legacy?.watchHistory?.[0]?.postId;
      if (!postId) return false;
      await WatchHistoryItem.deleteOne({ userId, postId }, { session });
    }
    await User.updateOne({ _id: userId }, { $pull: { watchHistory: { postId } } }, { session });
    return true;
  });
};

export const clearWatchHistory = async (userId: string) => mongoose.connection.transaction(async session => {
  const legacy = await User.updateOne({ _id: userId }, { $set: { watchHistoryMigrated: true }, $unset: { watchHistory: 1 } }, { session });
  const result = await WatchHistoryItem.deleteMany({ userId }, { session });
  return result.deletedCount > 0 || legacy.modifiedCount > 0;
});
