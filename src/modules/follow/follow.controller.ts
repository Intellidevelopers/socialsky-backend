import { Request, Response, NextFunction } from 'express';
import { followService } from './follow.service';
import { Types } from 'mongoose';
import logger from '../../shared/logger';

export class FollowController {
  follow = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const followerId = (req as any).user.id;
      const followingId = req.params.followingId as string;
      await followService.followUser(new Types.ObjectId(followerId), followingId);
      res.status(200).json({
        status: 'success',
        message: 'Successfully followed user',
      });
    } catch (err) {
      logger.error('Error in follow:', err);
      next(err);
    }
  };

  unfollow = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const followerId = (req as any).user.id;
      const followingId = req.params.followingId as string;
      await followService.unfollowUser(new Types.ObjectId(followerId), followingId);
      res.status(200).json({
        status: 'success',
        message: 'Successfully unfollowed user',
      });
    } catch (err) {
      logger.error('Error in unfollow:', err);
      next(err);
    }
  };

  getMyFollowers = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id as string;
      const result = await followService.getFollowers(userId, req.query as any, userId);
      res.status(200).json({
        status: 'success',
        message: 'Followers retrieved',
        data: result,
      });
    } catch (err) {
      logger.error('Error in getMyFollowers:', err);
      next(err);
    }
  };

  getMyFollowing = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id as string;
      const result = await followService.getFollowing(userId, req.query as any, userId);
      res.status(200).json({
        status: 'success',
        message: 'Following retrieved',
        data: result,
      });
    } catch (err) {
      logger.error('Error in getMyFollowing:', err);
      next(err);
    }
  };

  getUserFollowers = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.params.userId as string;
      const requestingUserId = (req as any).user.id as string;
      const result = await followService.getFollowers(userId, req.query as any, requestingUserId);
      res.status(200).json({
        status: 'success',
        message: 'Followers retrieved',
        data: result,
      });
    } catch (err) {
      logger.error('Error in getUserFollowers:', err);
      next(err);
    }
  };

  getUserFollowing = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.params.userId as string;
      const requestingUserId = (req as any).user.id as string;
      const result = await followService.getFollowing(userId, req.query as any, requestingUserId);
      res.status(200).json({
        status: 'success',
        message: 'Following retrieved',
        data: result,
      });
    } catch (err) {
      logger.error('Error in getUserFollowing:', err);
      next(err);
    }
  };

  getStats = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const targetUserId = (req.params.userId || (req as any).user.id) as string;
      const requestingUserId = (req as any).user.id as string;
      
      const [stats, isFollowing] = await Promise.all([
        followService.getStats(targetUserId),
        followService.isFollowing(requestingUserId, targetUserId)
      ]);

      res.status(200).json({
        status: 'success',
        message: 'Follow stats retrieved',
        data: {
          ...stats,
          isFollowing
        },
      });
    } catch (err) {
      logger.error('Error in getStats:', err);
      next(err);
    }
  };
}

export const followController = new FollowController();
