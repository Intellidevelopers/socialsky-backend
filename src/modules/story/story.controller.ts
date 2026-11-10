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

  sendInteraction = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const message = await storyService.sendStoryInteraction(
        req.params.storyId as string,
        new Types.ObjectId(userId),
        req.body.action,
        req.body.text
      );
      res.status(201).json({ status: 'success', data: message });
    } catch (err) {
      logger.error('Error sending story interaction:', err);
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

  archiveStory = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const { storyId } = req.params;
      await storyService.archiveStory(storyId as string, new Types.ObjectId(userId));
      
      res.status(200).json({
        status: 'success',
        message: 'Story archived',
      });
    } catch (err) {
      logger.error('Error in archiveStory:', err);
      next(err);
    }
  };

  unarchiveStory = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const { storyId } = req.params;
      await storyService.unarchiveStory(storyId as string, new Types.ObjectId(userId));
      
      res.status(200).json({
        status: 'success',
        message: 'Story unarchived',
      });
    } catch (err) {
      logger.error('Error in unarchiveStory:', err);
      next(err);
    }
  };

  getArchivedStories = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const stories = await storyService.getArchivedStories(new Types.ObjectId(userId));
      
      res.status(200).json({
        status: 'success',
        data: stories,
      });
    } catch (err) {
      logger.error('Error in getArchivedStories:', err);
      next(err);
    }
  };

  toggleNotifications = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const { creatorId } = req.params;
      const { enable } = req.body;
      
      await storyService.toggleStoryNotifications(
        new Types.ObjectId(userId),
        new Types.ObjectId(creatorId as string),
        enable
      );
      
      res.status(200).json({
        status: 'success',
        message: `Story notifications ${enable ? 'enabled' : 'disabled'}`,
      });
    } catch (err) {
      logger.error('Error in toggleNotifications:', err);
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
