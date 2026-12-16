import bcrypt from 'bcrypt';
import { AuthenticationError } from '../../shared/errors/app-error';
import { SocketService } from '../../shared/services/socket.service';
import { User } from './auth.schema';
import { Types } from 'mongoose';
import { Follow } from '../follow/follow.schema';
import Post from '../posts/posts.schema';
import { Story } from '../story/story.schema';
import { RegisterDTO, UpdateProfileDTO } from './auth.types';
import { normalizeSearchText } from '../../shared/search/search-normalize';

export const createUser = async (userData: RegisterDTO) => {
  const user = new User({
    email: userData.email,
    password: userData.password,
    username: userData.username,
    fullName: userData.fullName,
    searchFullName: normalizeSearchText(userData.fullName),
    searchUsername: normalizeSearchText(userData.username),
  });
  return user.save();
};

export const findUserByEmail = async (email: string) => {
  return User.findOne({ email });
};

export const findUserById = async (id: string) => {
  return User.findById(id);
};

const profileSelection = {
  _id: 1, email: 1, isEmailVerified: 1, fullName: 1, username: 1, profilePhoto: 1,
  bio: 1, location: 1, link1: 1, link2: 1, interests: 1, createdAt: 1,
};

// A single profile is selected by its authenticated ID. Each indexed lookup
// returns at most one counter, never a list of related documents.
export function ownProfileQuery(owner: Types.ObjectId, now = new Date()) {
  return User.aggregate<{
    profile: Record<string, unknown>;
    followers: { count: number }[];
    following: { count: number }[];
    likes: { count: number }[];
    story: { _id: Types.ObjectId }[];
  }>([
    { $match: { _id: owner, isEmailVerified: true, suspendedAt: null, deletedAt: null } },
    { $project: profileSelection },
    { $replaceWith: { profile: '$$ROOT' } },
    { $lookup: {
      from: Follow.collection.name, as: 'followers',
      pipeline: [{ $match: { following: owner } }, { $count: 'count' }],
    } },
    { $lookup: {
      from: Follow.collection.name, as: 'following',
      pipeline: [{ $match: { follower: owner } }, { $count: 'count' }],
    } },
    { $lookup: {
      from: Post.collection.name, as: 'likes',
      pipeline: [
        { $match: { user: owner, isDeleted: false } },
        { $group: { _id: null, count: { $sum: { $size: { $ifNull: ['$likes', []] } } } } },
      ],
    } },
    { $lookup: {
      from: Story.collection.name, as: 'story',
      pipeline: [
        { $match: { user: owner, isDeleted: false, isArchived: false, expiresAt: { $gt: now } } },
        { $limit: 1 }, { $project: { _id: 1 } },
      ],
    } },
  ]);
}

export async function findOwnProfile(id: string) {
  const [row] = await ownProfileQuery(new Types.ObjectId(id));
  if (!row) return null;
  return {
    // Preserve schema defaults for profiles written by older versions.
    user: User.hydrate(row.profile, profileSelection),
    hasStories: row.story.length > 0,
    stats: {
      followersCount: row.followers[0]?.count ?? 0,
      followingCount: row.following[0]?.count ?? 0,
      likesCount: row.likes[0]?.count ?? 0,
      isFollowing: false,
    },
  };
}

export const findUserByUsername = async (username: string) => {
  return User.findOne({ username });
};

export const markEmailAsVerified = async (email: string) => {
  return User.findOneAndUpdate({ email, isEmailVerified: false, deletedAt: null, suspendedAt: null }, { isEmailVerified: true }, { returnDocument: 'after' });
};

export const updatePushToken = async (userId: string, sid: string, pushToken: string) => {
  // The authenticated session owns the delivery address. A push token is
  // never a credential, and a late registration cannot revive a revoked device.
  const result = await User.updateOne(
    { _id: userId, 'devices._id': sid, deletedAt: null, suspendedAt: null },
    { $set: { pushToken, pushSessionId: new Types.ObjectId(sid), 'devices.$.lastActive': new Date() } }
  );
  if (!result.matchedCount) return false;
  await User.updateMany({ pushToken, _id: { $ne: userId } }, { $unset: { pushToken: 1, pushSessionId: 1 } });
  return true;
};

export const clearPushToken = async (userId: string) => {
  console.log('[REPO] clearPushToken called with:', { userId });
  const user = await User.findByIdAndUpdate(
    userId,
    { pushToken: null },
    { returnDocument: 'after' }
  );
  return user;
};

export const updatePassword = async (userId: string, password: string, version: number) => {
  const hash = await bcrypt.hash(password, 10);
  const result = await User.updateOne(
    { _id: userId, tokenVersion: version, deletedAt: null, suspendedAt: null },
    { $set: { password: hash, devices: [], pushToken: null }, $inc: { tokenVersion: 1 } }
  );
  if (!result.modifiedCount) throw new AuthenticationError();
  SocketService.disconnectUser(userId);
};

export const updateProfile = async (userId: string, profileData: UpdateProfileDTO) => {
  const updateData: UpdateProfileDTO & { searchFullName?: string; searchUsername?: string } = {};
  for (const field of ['username','fullName','bio','location','link1','interests','profilePhoto'] as const) {
    if (Object.prototype.hasOwnProperty.call(profileData, field)) Object.assign(updateData, { [field]: profileData[field] });
  }
  if (Object.prototype.hasOwnProperty.call(profileData, 'fullName')) {
    updateData.searchFullName = normalizeSearchText(profileData.fullName);
  }
  if (Object.prototype.hasOwnProperty.call(profileData, 'username')) {
    updateData.searchUsername = normalizeSearchText(profileData.username);
  }

  // Set profile location as a complete value. This safely replaces legacy
  // string locations instead of trying to write `location.city` below one.
  return User.findByIdAndUpdate(userId, { $set: updateData }, { returnDocument: 'after' });
};

export const findUsersByIds = async (ids: string[]) => {
  return User.find({ _id: { $in: ids } });
};
