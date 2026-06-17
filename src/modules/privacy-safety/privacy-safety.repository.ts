import { User } from '../auth/auth.schema';
import { IPrivacySettings } from '../auth/auth.interface';
import { Types } from 'mongoose';

export const getPrivacySettings = async (userId: string): Promise<IPrivacySettings | null> => {
  const user = await User.findById(userId);
  return user?.privacy || null;
};

export const updatePrivacySettings = async (
  userId: string, settings: Partial<IPrivacySettings>
): Promise<IPrivacySettings | null> => {
  const user = await User.findByIdAndUpdate(
    userId, 
    { $set: { 
      ...Object.fromEntries(Object.entries(settings).map(([k, v]) => [`privacy.${k}`, v])) 
    } },
    { returnDocument: 'after' }
  );
  return user?.privacy || null;
};

export const blockUser = async (currentUserId: string, targetUserId: string) => {
  console.log('[blockUser] Blocking user:', { currentUserId, targetUserId });
  
  // Verify target user exists
  const targetUser = await User.findById(targetUserId);
  if (!targetUser) {
    console.log('[blockUser] Target user not found:', targetUserId);
    throw new Error('Target user not found');
  }
  
  const user = await User.findByIdAndUpdate(
    currentUserId,
    { $addToSet: { blockedUsers: new Types.ObjectId(targetUserId) } },
    { returnDocument: 'after' }
  ).populate('blockedUsers', 'fullName username profilePhoto');
  console.log('[blockUser] Updated user:', user);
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
  console.log('[getBlockedUsers] Looking for user with ID:', userId);
  
  const user = await User.findById(userId).populate('blockedUsers', '_id fullName username profilePhoto');
  console.log('[getBlockedUsers] Populated user:', user);
  console.log('[getBlockedUsers] Blocked users:', user?.blockedUsers);
  
  // Filter out null values (users that no longer exist)
  const validBlockedUsers = (user?.blockedUsers || []).filter(
    (blockedUser: any) => blockedUser !== null
  );
  
  console.log('[getBlockedUsers] Valid blocked users:', validBlockedUsers);
  
  // Clean up the database by removing invalid IDs (if any)
  const originalBlockedUsers = user?.blockedUsers || [];
  if (user && validBlockedUsers.length !== originalBlockedUsers.length) {
    console.log('[getBlockedUsers] Cleaning up invalid blocked user IDs');
    const validIds = validBlockedUsers.map(u => u._id);
    await User.findByIdAndUpdate(
      userId,
      { $set: { blockedUsers: validIds } }
    );
  }
  
  return validBlockedUsers;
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
