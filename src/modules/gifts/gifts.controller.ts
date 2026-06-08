import { Request, Response, NextFunction } from 'express';
import { livestreamService } from '../livestream/livestream.service';

export class GiftsController {
  getGifts = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const gifts = await livestreamService.getGifts();
      res.json({ status: 'success', data: gifts });
    } catch (error) {
      next(error);
    }
  };
}

export const giftsController = new GiftsController();
