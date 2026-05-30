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

  async getStats(userId: Types.ObjectId) {
    const [followersCount, followingCount] = await Promise.all([
      Follow.countDocuments({ following: userId }),
      Follow.countDocuments({ follower: userId }),
    ]);
    return { followersCount, followingCount };
  }
}

export const followRepository = new FollowRepository();
