import { Types } from 'mongoose';
import { Follow } from './follow.schema';
import { IFollow } from './follow.interface';
import { FollowQueryDto } from './follow.types';

const USER_SELECT = '_id username fullName profilePhoto bio';

export class FollowRepository {
  async follow(followerId: Types.ObjectId, followingId: Types.ObjectId): Promise<IFollow> {
    const follow = new Follow({ follower: followerId, following: followingId });
    return follow.save();
  }

  async unfollow(followerId: Types.ObjectId, followingId: Types.ObjectId): Promise<boolean> {
    const result = await Follow.deleteOne({ follower: followerId, following: followingId });
    return result.deletedCount > 0;
  }

  async isFollowing(followerId: Types.ObjectId, followingId: Types.ObjectId): Promise<boolean> {
    const follow = await Follow.findOne({ follower: followerId, following: followingId });
    return !!follow;
  }

  async getFollowers(userId: Types.ObjectId, query: FollowQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const skip = (page - 1) * limit;

    const [followers, total] = await Promise.all([
      Follow.find({ following: userId })
        .populate('follower', USER_SELECT)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Follow.countDocuments({ following: userId }),
    ]);

    return { followers, total };
  }

  async getFollowing(userId: Types.ObjectId, query: FollowQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const skip = (page - 1) * limit;

    const [following, total] = await Promise.all([
      Follow.find({ follower: userId })
        .populate('following', USER_SELECT)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Follow.countDocuments({ follower: userId }),
    ]);

    return { following, total };
  }

  async getFollowerIds(userId: Types.ObjectId): Promise<string[]> {
    const followers = await Follow.find({ following: userId }).select('follower');
    return followers.map(f => f.follower.toString());
  }

  async getStats(userId: Types.ObjectId): Promise<{ followersCount: number; followingCount: number }> {
    const [followersCount, followingCount] = await Promise.all([
      Follow.countDocuments({ following: userId }),
      Follow.countDocuments({ follower: userId }),
    ]);
    return { followersCount, followingCount };
  }

  async findRelationships(requestingUserId: Types.ObjectId, targetUserIds: Types.ObjectId[]) {
    const [following, followers] = await Promise.all([
      Follow.find({
        follower: requestingUserId,
        following: { $in: targetUserIds }
      }).select('following'),
      Follow.find({
        following: requestingUserId,
        follower: { $in: targetUserIds }
      }).select('follower')
    ]);

    return {
      followingIds: following.map(f => f.following.toString()),
      followerIds: followers.map(f => f.follower.toString())
    };
  }

  async getFriendsIds(userId: Types.ObjectId): Promise<string[]> {
    const [following, followers] = await Promise.all([
      Follow.find({ follower: userId }).select('following'),
      Follow.find({ following: userId }).select('follower')
    ]);

    const followingIds = new Set(following.map(f => f.following.toString()));
    const friendsIds = followers
      .map(f => f.follower.toString())
      .filter(id => followingIds.has(id));

    return friendsIds;
  }
}

export const followRepository = new FollowRepository();
