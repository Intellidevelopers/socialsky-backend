import { Request, Response, NextFunction } from 'express';
import * as AnalyticsService from './analytics.service';

export const recordDeliveryEvent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    await AnalyticsService.recordDeliveryEvent(req.body);
    res.status(200).json({ status: 'success', message: 'Event recorded' });
  } catch (error) {
    next(error);
  }
};

export const getCampaignAnalytics = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { campaignId } = req.params;
    const { startDate, endDate } = req.query;
    const analytics = await AnalyticsService.getCampaignAnalytics(userId, campaignId as string, {
      startDate: startDate as string,
      endDate: endDate as string,
    });
    res.status(200).json({ status: 'success', data: analytics });
  } catch (error) {
    next(error);
  }
};

export const getWalletSpendAnalytics = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { startDate, endDate } = req.query;
    const analytics = await AnalyticsService.getWalletSpendAnalytics(userId, {
      startDate: startDate as string,
      endDate: endDate as string,
    });
    res.status(200).json({ status: 'success', data: analytics });
  } catch (error) {
    next(error);
  }
};
