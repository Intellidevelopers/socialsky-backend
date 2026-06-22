import { Request, Response, NextFunction } from 'express';
import * as DeliveryService from './delivery.service';

export const getFeedAd = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const ad = await DeliveryService.getFeedAd(userId, req.query);
    res.status(200).json({ status: 'success', data: { ad } });
  } catch (error) {
    next(error);
  }
};

export const getReelAd = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const ad = await DeliveryService.getReelAd(userId, req.query);
    res.status(200).json({ status: 'success', data: { ad } });
  } catch (error) {
    next(error);
  }
};
