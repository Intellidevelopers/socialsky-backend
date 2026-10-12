import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { shareService } from './share.service';
import logger from '../../shared/logger';

export class ShareController {
  getSuggestedChats = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const suggestions = await shareService.getSuggestedChats(new Types.ObjectId(userId));
      
      res.status(200).json({
        status: 'success',
        data: suggestions
      });
    } catch (err) {
      logger.error('Error in getSuggestedChats:', err);
      next(err);
    }
  };

  shareToChat = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await shareService.shareToChat(new Types.ObjectId(userId), req.body);
      
      res.status(200).json({
        status: 'success',
        data: result
      });
    } catch (err) {
      logger.error('Error in shareToChat:', err);
      next(err);
    }
  };

  trackIntent = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await shareService.trackIntent(new Types.ObjectId(userId), req.body);

      res.status(201).json({
        status: 'success',
        data: result
      });
    } catch (err) {
      logger.error('Error in trackIntent:', err);
      next(err);
    }
  };

  trackCompleted = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await shareService.trackCompleted(new Types.ObjectId(userId), req.body);

      res.status(201).json({
        status: 'success',
        data: result
      });
    } catch (err) {
      logger.error('Error in trackCompleted:', err);
      next(err);
    }
  };

  generateLink = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { type, id } = req.params;
      const link = shareService.generateDeepLink(type as any, id as string);
      
      res.status(200).json({
        status: 'success',
        data: { link }
      });
    } catch (err) {
      logger.error('Error in generateLink:', err);
      next(err);
    }
  };
}

export const shareController = new ShareController();
