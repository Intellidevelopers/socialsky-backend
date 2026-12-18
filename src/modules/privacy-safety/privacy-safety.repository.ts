import { Chat } from '../chat/chat.schema';
import { detach as detachPairing } from '../family-settings/family-settings.service';
import { GuardianPairModel } from '../family-settings/guardian.schema';
import { Follow } from '../follow/follow.schema';
import { NotFoundError, ValidationError } from '../../shared/errors/app-error';
import { User } from '../auth/auth.schema';
import { IPrivacySettings } from '../auth/auth.interface';
import { Types } from 'mongoose';

export const getPrivacySettings = async (userId: string): Promise<IPrivacySettings | null> => {
  const user = await User.findById(userId, 'privacy');
  return user?.privacy || null;
};

export const updatePrivacySettings = async (
  userId: string, settings: Partial<IPrivacySettings>
): Promise<IPrivacySettings | null> => {
  const switches = ['privateAccount', 'profileDiscovery', 'readReceipts', 'downloads', 'profileViews', 'reuse'];
  const audiences = ['comments', 'mentions', 'followingList', 'likedVideos', 'messageRequests'];
  if (!settings || typeof settings !== 'object' || Array.isArray(settings) || !Object.keys(settings).length ||
      Object.entries(settings).some(([field, value]) => switches.includes(field)
        ? typeof value !== 'boolean'
        : !audiences.includes(field) || typeof value !== 'string' || !['everyone', 'followers', 'nobody'].includes(value))) {
    throw new ValidationError('Invalid privacy setting');
  }
  // Patch only supplied keys, so edits from another device remain intact.
  const user = await User.findByIdAndUpdate(
    userId,
    { $set: Object.fromEntries(Object.entries(settings).map(([k, v]) => ['privacy.' + k, v])) },
    { returnDocument: 'after', projection: 'privacy', runValidators: true }
  );
  return user?.privacy || null;
};

export const blockUser = async (currentUserId: string, targetUserId: string) => {
  if (currentUserId === targetUserId.toLowerCase()) throw new ValidationError('You cannot block yourself');
  if (!await User.exists({ _id: targetUserId, deletedAt: null })) throw new NotFoundError('User not found');
  // Apply the block first. User-facing reads check the block independently of follow edges.
  const user = await User.findByIdAndUpdate(
    currentUserId,
    { $addToSet: { blockedUsers: new Types.ObjectId(targetUserId) }, $pull: { storyNotificationsFrom: targetUserId } },
    { returnDocument: 'after', projection: 'blockedUsers' }
  ).populate('blockedUsers', '_id fullName username profilePhoto');
  await Promise.all([
    detachPairing(currentUserId, undefined, targetUserId),
    GuardianPairModel.deleteMany({ $or: [{ guardian: currentUserId, teen: targetUserId }, { guardian: targetUserId, teen: currentUserId }] }),
    Chat.updateMany({ participants: { $all: [currentUserId, targetUserId] }, requestState: 'pending' },
      { $set: { requestState: 'declined' }, $unset: { requestNote: 1, requestRecipient: 1 } }),
    Follow.deleteMany({ $or: [
      { follower: currentUserId, following: targetUserId }, { following: currentUserId, follower: targetUserId },
    ] }),
    User.updateOne({ _id: targetUserId }, { $pull: { storyNotificationsFrom: currentUserId } }),
  ]);
  return user?.blockedUsers || [];
};

export const unblockUser = async (currentUserId: string, targetUserId: string) => {
  const user = await User.findByIdAndUpdate(
    currentUserId,
    { $pull: { blockedUsers: new Types.ObjectId(targetUserId) } },
    { returnDocument: 'after' }
  ).populate('blockedUsers', 'fullName username profilePhoto');
  return user?.blockedUsers || [];
};

export const getBlockedUsers = async (userId: string) => {
  const user = await User.findById(userId, 'blockedUsers')
    .populate({ path: 'blockedUsers', select: '_id fullName username profilePhoto', match: { deletedAt: null } });
  return user?.blockedUsers || [];
};

export const muteWord = async (userId: string, word: string) => {
  const user = await User.findByIdAndUpdate(
    userId,
    { $addToSet: { 'contentPreferences.filterKeywords': word } },
    { returnDocument: 'after' }
  );
  return user?.contentPreferences?.filterKeywords || [];
};

export const unmuteWord = async (userId: string, word: string) => {
  const user = await User.findByIdAndUpdate(
    userId,
    { $pull: { 'contentPreferences.filterKeywords': word } },
    { returnDocument: 'after' }
  );
  return user?.contentPreferences?.filterKeywords || [];
};

export const getMutedWords = async (userId: string) => {
  const user = await User.findById(userId);
  return user?.contentPreferences?.filterKeywords || [];
};
