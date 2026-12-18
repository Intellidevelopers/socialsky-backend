import { UploadSession } from '../posts/multipart';
import { WatchHistoryItem, WatchHistoryEvent } from '../watch-history/watch-history.schema';
import { randomUUID } from 'node:crypto';
import { detach as detachPairing } from '../family-settings/family-settings.service';
import { GuardianPairModel } from '../family-settings/guardian.schema';
import bcrypt from 'bcrypt';
import mongoose, { Schema } from 'mongoose';
import { User } from './auth.schema';
import { Follow } from '../follow/follow.schema';
import { HashtagFollow } from '../hashtags/hashtag.schema';
import { Chat, Message } from '../chat/chat.schema';
import { Mention } from '../mentions/mention.schema';
import { Notification } from '../notifications/notifications.schema';
import { SecurityEmail } from '../password-security/password-security.schema';
import { PlaybackTelemetry } from '../playback-telemetry/playback-telemetry.schema';
import { ProfileView } from '../profile-view/profile-view.schema';
import { RecentSearch } from '../search/search.schema';
import { Share } from '../share/share.schema';
import { Story } from '../story/story.schema';
import Post from '../posts/posts.schema';
import { SocketService } from '../../shared/services/socket.service';
import { AuthenticationError, ValidationError } from '../../shared/errors/app-error';
import { JOB_TYPES } from '../../jobs/constants/job-types';
import { jobService } from '../../jobs/services/job.service';

export const ErasureReceipt = mongoose.model('ErasureReceipt', new Schema({
  receiptId: { type: String, required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, required: true, unique: true },
  status: { type: String, required: true, enum: ['pending', 'review_required'] },
  localCleanupAt: Date,
  outstanding: [String],
}, { timestamps: true }));

// Keep a separate, bounded record per resource for provider reconciliation.
// A URL from a historical client is not proof that a user owned a storage key.
const ErasureAsset = mongoose.model('ErasureAsset', new Schema({
  _id: String, receiptId: { type: String, index: true }, refs: [String],
}));

export async function requestErasure(
  auth: { id: string; sid: string; tokenVersion: number }, password: string
) {
  const filter = { _id: auth.id, tokenVersion: auth.tokenVersion, 'devices._id': auth.sid, deletedAt: null };
  const user = await User.findOne(filter, 'password');
  if (!user || !await bcrypt.compare(password, user.password)) throw new ValidationError('Incorrect password');
  const receiptId = randomUUID();
  await mongoose.connection.transaction(async session => {
    const disabled = await User.updateOne(filter, {
      $set: { deletedAt: new Date(), devices: [], pushToken: null, isEmailVerified: false, staffCapabilities: [] },
      $inc: { tokenVersion: 1 },
    }, { session });
    if (!disabled.modifiedCount) throw new AuthenticationError();
    await ErasureReceipt.create([{
      receiptId, userId: auth.id, status: 'pending',
      outstanding: ['storage-and-cdn', 'backups', 'shared-and-licensed-media', 'safety-and-financial-retention'],
    }], { session });
    await jobService.enqueue(JOB_TYPES.ERASE_ACCOUNT, { receiptId }, { session, dedupeKey: 'erase:' + receiptId });
  });
  SocketService.disconnectUser(auth.id);
  return { receiptId, status: 'pending' };
}

async function rememberAssets(receiptId: string, kind: string, row: any) {
  const refs = new Set<string>();
  const add = (item: any) => {
    if (typeof item === 'string' && item && !item.startsWith('data:')) refs.add(item.split(/[?#]/)[0]);
    if (item && typeof item === 'object') Object.values(item).forEach(add);
  };
  const { _id, ...fields } = row;
  add(fields);
  if (refs.size) {
    await ErasureAsset.updateOne({ _id: [receiptId, kind, _id].join(':') },
      { $set: { receiptId, refs: [...refs] } }, { upsert: true });
  }
}

export async function eraseAccount(receiptId: string): Promise<void> {
  if (!receiptId) throw new Error('Missing erasure receipt');
  const receipt = await ErasureReceipt.findOne({ receiptId }).orFail();
  if (receipt.status !== 'pending') return;
  const id = receipt.userId;
  const user = await User.findById(id, 'email deletedAt profilePhoto').lean();
  if (user && !user.deletedAt) throw new Error('Erasure requires an inactive account');
  if (user) {
    await rememberAssets(receiptId, 'account', { _id: id, profilePhoto: user.profilePhoto });
    await mongoose.connection.collection('otps').deleteMany({ email: user.email.toLowerCase() });
  }

  // Idempotent on retry. Inventory before removing local links, without buffering an entire account.
  // Session IDs are scoped to the owner. Retain the private object key for
  // provider reconciliation, never the filename, checksum or signed grant.
  const uploads = { _id: { $gte: id + '/', $lt: id + '0' } };
  for await (const row of UploadSession.find(uploads).select('object').lean().cursor()) {
    await rememberAssets(receiptId, 'upload', row);
    await UploadSession.deleteOne({ _id: row._id });
  }
  const postFields = 'storageKey playbackKey mediaUrl mediaThumbnail originalMediaUrl playbackUrl previewUrl thumbnails mediaVariants.url media.url media.thumbnail media.storageKey media.playbackKey media.playbackUrl media.variants.url media.thumbnails';
  for await (const row of Post.find({ user: id }, postFields).lean().cursor()) {
    await rememberAssets(receiptId, 'post', row);
    await Post.deleteOne({ _id: row._id, user: id });
  }
  for await (const row of Story.find({ user: id }, 'mediaUrl thumbnailUrl').lean().cursor()) {
    await rememberAssets(receiptId, 'story', row);
    await Story.deleteOne({ _id: row._id, user: id });
  }
  for await (const row of Message.find({ sender: id }, 'media.url media.thumbnail').lean().cursor()) {
    await rememberAssets(receiptId, 'message', row);
    await Message.deleteOne({ _id: row._id, sender: id });
  }

  await Chat.deleteMany({ participants: id, requestState: { $in: ['pending', 'declined'] } });
  await detachPairing(String(id));
  await GuardianPairModel.deleteMany({ $or: [{ guardian: id }, { teen: id }] });
  await Follow.deleteMany({ $or: [{ follower: id }, { following: id }] });
  await HashtagFollow.deleteMany({ userId: id });
  await SecurityEmail.deleteMany({ userId: id });
  await RecentSearch.deleteMany({ userId: id });
  await WatchHistoryItem.deleteMany({ userId: id });
  await WatchHistoryEvent.deleteMany({ userId: id });
  await PlaybackTelemetry.deleteMany({ user: id });
  await ProfileView.deleteMany({ $or: [{ viewer: id }, { profileOwner: id }] });
  await Mention.deleteMany({ $or: [{ userId: id }, { mentionedUserId: id }] });
  await Notification.deleteMany({ $or: [{ sender: id }, { recipient: id }] });
  await Share.deleteMany({ $or: [{ sender: id }, { recipient: id }] });
  await User.updateMany({ $or: [{ blockedUsers: id }, { storyNotificationsFrom: id }, { dismissedSuggestions: id }] },
    { $pull: { blockedUsers: id, storyNotificationsFrom: id, dismissedSuggestions: id } });
  await Story.updateMany({ $or: [{ seenBy: id }, { mentions: id }] }, { $pull: { seenBy: id, mentions: id } });
  await Post.updateMany({ $or: [{ likes: id }, { bookmarks: id }, { reposts: id }, { mentions: id },
      { 'viewedBy.userId': id }, { 'comments.user': id }] },
    { $pull: { likes: id, bookmarks: id, reposts: id, mentions: id, viewedBy: { userId: id }, comments: { user: id } } });
  await Post.updateMany({ 'comments.replies.user': id }, { $pull: { 'comments.$[].replies': { user: id } } });
  await User.deleteOne({ _id: id, deletedAt: { $ne: null } });
  await ErasureReceipt.updateOne({ receiptId, status: 'pending' },
    { $set: { status: 'review_required', localCleanupAt: new Date() } });
}
