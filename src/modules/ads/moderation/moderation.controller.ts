import { Request, Response, NextFunction } from 'express';
import * as ModerationService from './moderation.service';

// Advertiser Moderation
export const getPendingAdvertisers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const advertisers = await ModerationService.getPendingAdvertisers();
    res.status(200).json({ status: 'success', data: advertisers });
  } catch (error) {
    next(error);
  }
};

export const approveAdvertiser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const adminUserId = (req as any).user?.id;
    const { advertiserId } = req.params;
    const advertiser = await ModerationService.approveAdvertiser(adminUserId, advertiserId as string);
    res.status(200).json({ status: 'success', data: advertiser });
  } catch (error) {
    next(error);
  }
};

export const rejectAdvertiser = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const adminUserId = (req as any).user?.id;
    const { advertiserId } = req.params;
    const { reason } = req.body;
    const advertiser = await ModerationService.rejectAdvertiser(adminUserId, advertiserId as string, reason);
    res.status(200).json({ status: 'success', data: advertiser });
  } catch (error) {
    next(error);
  }
};

// Campaign Moderation
export const getPendingCampaigns = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const campaigns = await ModerationService.getPendingCampaigns();
    res.status(200).json({ status: 'success', data: campaigns });
  } catch (error) {
    next(error);
  }
};

export const approveCampaign = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const adminUserId = (req as any).user?.id;
    const { campaignId } = req.params;
    const campaign = await ModerationService.approveCampaign(adminUserId, campaignId as string);
    res.status(200).json({ status: 'success', data: campaign });
  } catch (error) {
    next(error);
  }
};

export const rejectCampaign = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const adminUserId = (req as any).user?.id;
    const { campaignId } = req.params;
    const { reason } = req.body;
    const campaign = await ModerationService.rejectCampaign(adminUserId, campaignId as string, reason);
    res.status(200).json({ status: 'success', data: campaign });
  } catch (error) {
    next(error);
  }
};

// Creative Moderation
export const getPendingCreatives = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const creatives = await ModerationService.getPendingCreatives();
    res.status(200).json({ status: 'success', data: creatives });
  } catch (error) {
    next(error);
  }
};

export const approveCreative = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const adminUserId = (req as any).user?.id;
    const { creativeId } = req.params;
    const creative = await ModerationService.approveCreative(adminUserId, creativeId as string);
    res.status(200).json({ status: 'success', data: creative });
  } catch (error) {
    next(error);
  }
};

export const rejectCreative = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const adminUserId = (req as any).user?.id;
    const { creativeId } = req.params;
    const { reason } = req.body;
    const creative = await ModerationService.rejectCreative(adminUserId, creativeId as string, reason);
    res.status(200).json({ status: 'success', data: creative });
  } catch (error) {
    next(error);
  }
};

export const requestCreativeChanges = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const adminUserId = (req as any).user?.id;
    const { creativeId } = req.params;
    const { note } = req.body;
    const creative = await ModerationService.requestCreativeChanges(adminUserId, creativeId as string, note);
    res.status(200).json({ status: 'success', data: creative });
  } catch (error) {
    next(error);
  }
};
