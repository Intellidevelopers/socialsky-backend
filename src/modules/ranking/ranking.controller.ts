import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { rankingService } from './ranking.service';
import { recommendationService } from './recommendation.service';
import logger from '../../shared/logger';

export class RankingController {
  getForYou = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const includeDebug = req.query.debug === 'true' && (req as any).user?.isAdmin;
      const result = await rankingService.getForYouFeed(
        new Types.ObjectId(userId),
        { ...req.query as any, includeDebug }
      );
      res.status(200).json({
        status: 'success',
        message: 'For You feed retrieved',
        data: result,
      });
    } catch (err) {
      logger.error('Error in getForYou ranking:', err);
      next(err);
    }
  };

  getFollowing = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const includeDebug = req.query.debug === 'true' && (req as any).user?.isAdmin;
      const result = await rankingService.getFollowingFeed(
        new Types.ObjectId(userId),
        { ...req.query as any, includeDebug }
      );
      res.status(200).json({
        status: 'success',
        message: 'Following feed retrieved',
        data: result,
      });
    } catch (err) {
      logger.error('Error in getFollowing ranking:', err);
      next(err);
    }
  };

  getRecommendedCreators = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const limit = Math.min(Number(req.query.limit) || 10, 20);
      const result = await recommendationService.getRecommendedCreators(
        new Types.ObjectId(userId),
        limit
      );
      res.status(200).json({
        status: 'success',
        message: 'Recommended creators retrieved',
        data: result,
      });
    } catch (err) {
      logger.error('Error in getRecommendedCreators:', err);
      next(err);
    }
  };

  dismissRecommendedCreator = async (req: Request, res: Response, next: NextFunction) => {
    try {
      await recommendationService.dismissRecommendedCreator(
        new Types.ObjectId((req as any).user.id),
        String(req.params.creatorId)
      );
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  getRecommendedContent = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const postId = String(req.params.postId);
      const limit = Math.min(Number(req.query.limit) || 10, 20);

      if (!postId || !Types.ObjectId.isValid(postId)) {
        res.status(400).json({ status: 'error', message: 'Invalid postId' });
        return;
      }

      const result = await recommendationService.getRecommendedContent(
        new Types.ObjectId(userId),
        postId,
        limit
      );
      res.status(200).json({
        status: 'success',
        message: 'Recommended content retrieved',
        data: result,
      });
    } catch (err) {
      logger.error('Error in getRecommendedContent:', err);
      next(err);
    }
  };
}

export const rankingController = new RankingController();
