import { Request, Response, NextFunction } from 'express';
import * as AdvertiserService from './advertiser.service';

export const createAdvertiser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const advertiser = await AdvertiserService.createAdvertiser(userId, req.body);
    res.status(201).json({ status: 'success', data: advertiser });
  } catch (error) {
    next(error);
  }
};

export const getAdvertiser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const advertiser = await AdvertiserService.getAdvertiser(userId);
    if (!advertiser) {
      return res.status(404).json({ status: 'error', message: 'Advertiser account not found' });
    }
    res.status(200).json({ status: 'success', data: advertiser });
  } catch (error) {
    next(error);
  }
};

export const updateAdvertiser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const advertiser = await AdvertiserService.updateAdvertiser(userId, req.body);
    res.status(200).json({ status: 'success', data: advertiser });
  } catch (error) {
    next(error);
  }
};

export const submitVerification = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const advertiser = await AdvertiserService.submitVerification(userId);
    res.status(200).json({ status: 'success', data: advertiser });
  } catch (error) {
    next(error);
  }
};
