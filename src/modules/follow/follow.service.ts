import { canInteract } from '../privacy-safety/interactions';
import { visibleAuthorIds, filterPeople } from '../../shared/services/audience.service';
import { NotFoundError } from '../../shared/errors/app-error';
import { Types } from 'mongoose';
import { followRepository } from './follow.repository';
import { FollowQueryDto, FollowStats } from './follow.types';
import { notificationService } from '../notifications/notifications.service';
import * as authRepository from '../auth/auth.repository';

export class FollowService {
  async followUser(followerId: Types.ObjectId, followingId: string) {
    if (followerId.toString() === followingId) {
      throw new Error('You cannot follow yourself');
    }

    if (!(await visibleAuthorIds(String(followerId), [followingId])).has(followingId)) throw new NotFoundError('User unavailable');
    const followingObjectId = new Types.ObjectId(followingId);
    const alreadyFollowing = await followRepository.isFollowing(followerId, followingObjectId);
    
    if (alreadyFollowing) {
      throw new Error('Already following this user');
    }

    const follow = await followRepository.follow(followerId, followingObjectId);

    // Trigger notification
    await notificationService.createNotification({
      recipient: followingObjectId,
      sender: followerId,
      type: 'follow',
    });

    return follow;
  }

  async unfollowUser(followerId: Types.ObjectId, followingId: string) {
    const followingObjectId = new Types.ObjectId(followingId);
    const result = await followRepository.unfollow(followerId, followingObjectId);
    
    if (!result) {
      throw new Error('You are not following this user');
    }
    
    return result;
  }

  async getFollowers(userId: string, query: FollowQueryDto, requestingUserId?: string) {
    if (!(await visibleAuthorIds(requestingUserId, [userId])).has(userId)) throw new NotFoundError('User unavailable');
    const { followers, total } = await followRepository.getFollowers(new Types.ObjectId(userId), query);
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;

    let enrichedData = await filterPeople(requestingUserId, followers.map((f: any) => f.follower));

    if (requestingUserId) {
      const targetIds = enrichedData.map((u: any) => u._id);
      const { followingIds, followerIds } = await followRepository.findRelationships(
        new Types.ObjectId(requestingUserId),
        targetIds
      );

      enrichedData = enrichedData.map((u: any) => {
        const uId = u._id.toString();
        const isFollowing = followingIds.includes(uId);
        const isFollower = followerIds.includes(uId);
        return {
          ...u,
          isFollowing,
          isFollower,
          isFriend: isFollowing && isFollower
        };
      });
    }

    return {
      data: enrichedData,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 0,
        hasNextPage: page < (Math.ceil(total / limit) || 0),
        hasPrevPage: page > 1,
      },
    };
  }

  async getFollowing(userId: string, query: FollowQueryDto, requestingUserId?: string) {
    if (!(await visibleAuthorIds(requestingUserId, [userId])).has(userId)) throw new NotFoundError('User unavailable');
    if (!requestingUserId || !await canInteract('followingList', userId, requestingUserId)) {
      throw new NotFoundError('Following list unavailable');
    }
    const { following, total } = await followRepository.getFollowing(new Types.ObjectId(userId), query);
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;

    let enrichedData = await filterPeople(requestingUserId, following.map((f: any) => f.following));

    if (requestingUserId) {
      const targetIds = enrichedData.map((u: any) => u._id);
      const { followingIds, followerIds } = await followRepository.findRelationships(
        new Types.ObjectId(requestingUserId),
        targetIds
      );

      enrichedData = enrichedData.map((u: any) => {
        const uId = u._id.toString();
        const isFollowing = followingIds.includes(uId);
        const isFollower = followerIds.includes(uId);
        return {
          ...u,
          isFollowing,
          isFollower,
          isFriend: isFollowing && isFollower
        };
      });
    }

    return {
      data: enrichedData,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 0,
        hasNextPage: page < (Math.ceil(total / limit) || 0),
        hasPrevPage: page > 1,
      },
    };
  }

  async getStats(userId: string): Promise<FollowStats> {
    const stats = await followRepository.getStats(new Types.ObjectId(userId));
    return { ...stats, likesCount: 0 }; // Default, will be overridden in AuthService if needed
  }

  async isFollowing(followerId: string, followingId: string): Promise<boolean> {
    if (followerId === followingId) return false;
    return followRepository.isFollowing(
      new Types.ObjectId(followerId),
      new Types.ObjectId(followingId)
    );
  }
}

export const followService = new FollowService();
