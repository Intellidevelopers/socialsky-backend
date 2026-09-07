import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { hashtagService } from './hashtag.service';

export class HashtagController {
  search = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const hashtags = await hashtagService.search(String(req.query.q || ''), Number(req.query.limit) || 20);
      res.status(200).json({ status: 'success', data: { hashtags } });
    } catch (error) {
      next(error);
    }
  };

  trending = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const hashtags = await hashtagService.trending(Number(req.query.limit) || 20);
      res.status(200).json({ status: 'success', data: { hashtags } });
    } catch (error) {
      next(error);
    }
  };

  feed = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const viewerId = new Types.ObjectId((req as any).user.id);
      const data = await hashtagService.getFeed(
        String(req.params.tag),
        req.query.cursor as string | undefined,
        Number(req.query.limit) || 20,
        viewerId
      );
      res.status(200).json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  };

  follow = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await hashtagService.follow(new Types.ObjectId((req as any).user.id), String(req.params.tag));
      res.status(200).json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  };

  unfollow = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await hashtagService.unfollow(new Types.ObjectId((req as any).user.id), String(req.params.tag));
      res.status(200).json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  };
}

export const hashtagController = new HashtagController();
