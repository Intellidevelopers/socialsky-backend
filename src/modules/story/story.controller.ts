import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { storyService } from './story.service';
import logger from '../../shared/logger';

export class StoryController {
  createStory = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      // When using .any(), files are in req.files
      const file = req.file || (req.files as Express.Multer.File[])?.[0];
      const story = await storyService.createStory(new Types.ObjectId(userId), req.body, file);
      
      res.status(201).json({
        status: 'success',
        data: story,
      });
    } catch (err) {
      logger.error('Error in createStory:', err);
      next(err);
    }
  };

  getStories = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const stories = await storyService.getStories(new Types.ObjectId(userId));
      
      res.status(200).json({
        status: 'success',
        data: stories,
      });
    } catch (err) {
      logger.error('Error in getStories:', err);
      next(err);
    }
  };

  markAsSeen = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const { storyId } = req.params;
      await storyService.markAsSeen(storyId as string, new Types.ObjectId(userId));
      
      res.status(200).json({
        status: 'success',
        message: 'Story marked as seen',
      });
    } catch (err) {
      logger.error('Error in markAsSeen:', err);
      next(err);
    }
  };

  deleteStory = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const { storyId } = req.params;
      await storyService.deleteStory(storyId as string, new Types.ObjectId(userId));
      
      res.status(200).json({
        status: 'success',
        message: 'Story deleted',
      });
    } catch (err) {
      logger.error('Error in deleteStory:', err);
      next(err);
    }
  };

  checkUserStories = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { userId } = req.params;
      const hasStories = await storyService.checkUserHasStories(userId as string);
      
      res.status(200).json({
        status: 'success',
        data: { hasStories },
      });
    } catch (err) {
      logger.error('Error in checkUserStories:', err);
      next(err);
    }
  };
}

export const storyController = new StoryController();
