import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { mentionService } from './mention.service';

export class MentionController {
  autocomplete = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = new Types.ObjectId((req as any).user.id);
      const users = await mentionService.autocomplete(String(req.query.q || ''), userId, Number(req.query.limit) || 10);
      res.status(200).json({ status: 'success', data: { users } });
    } catch (error) {
      next(error);
    }
  };
}

export const mentionController = new MentionController();
