import { ValidationError } from '../../../shared/errors/app-error';
import { Request, Response, NextFunction } from 'express';
import * as CampaignsService from './campaigns.service';

// Campaign Controllers
export const createCampaign = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const campaign = await CampaignsService.createCampaign(userId, campaignFields(req.body));
    res.status(201).json({ status: 'success', data: campaign });
  } catch (error) {
    next(error);
  }
};

export const getCampaigns = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const status = req.query.status as string;
    const campaigns = await CampaignsService.getCampaigns(userId, { page, limit, status });
    res.status(200).json({ status: 'success', data: campaigns });
  } catch (error) {
    next(error);
  }
};

export const getCampaign = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { campaignId } = req.params;
    const campaign = await CampaignsService.getCampaign(userId, campaignId as string);
    res.status(200).json({ status: 'success', data: campaign });
  } catch (error) {
    next(error);
  }
};

export const updateCampaign = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { campaignId } = req.params;
    const campaign = await CampaignsService.updateCampaign(userId, campaignId as string, { ...campaignFields(req.body), status: 'draft', reviewStatus: 'not_submitted' });
    res.status(200).json({ status: 'success', data: campaign });
  } catch (error) {
    next(error);
  }
};

export const pauseCampaign = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { campaignId } = req.params;
    const campaign = await CampaignsService.pauseCampaign(userId, campaignId as string);
    res.status(200).json({ status: 'success', data: campaign });
  } catch (error) {
    next(error);
  }
};

export const resumeCampaign = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { campaignId } = req.params;
    const campaign = await CampaignsService.resumeCampaign(userId, campaignId as string);
    res.status(200).json({ status: 'success', data: campaign });
  } catch (error) {
    next(error);
  }
};

export const submitCampaignForReview = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { campaignId } = req.params;
    const campaign = await CampaignsService.submitCampaignForReview(userId, campaignId as string);
    res.status(200).json({ status: 'success', data: campaign });
  } catch (error) {
    next(error);
  }
};

// Ad Group Controllers
export const createAdGroup = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { campaignId } = req.params;
    const adGroup = await CampaignsService.createAdGroup(userId, campaignId as string, adGroupFields(req.body));
    res.status(201).json({ status: 'success', data: adGroup });
  } catch (error) {
    next(error);
  }
};

export const getAdGroups = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { campaignId } = req.params;
    const adGroups = await CampaignsService.getAdGroups(userId, campaignId as string);
    res.status(200).json({ status: 'success', data: adGroups });
  } catch (error) {
    next(error);
  }
};

export const updateAdGroup = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { adGroupId } = req.params;
    const adGroup = await CampaignsService.updateAdGroup(userId, adGroupId as string, adGroupFields(req.body));
    res.status(200).json({ status: 'success', data: adGroup });
  } catch (error) {
    next(error);
  }
};

// Ad Creative Controllers
export const createAdCreative = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { adGroupId } = req.params;
    const creative = await CampaignsService.createAdCreative(userId, adGroupId as string, adCreativeFields(req.body));
    res.status(201).json({ status: 'success', data: creative });
  } catch (error) {
    next(error);
  }
};

export const getAdCreatives = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { adGroupId } = req.params;
    const creatives = await CampaignsService.getAdCreatives(userId, adGroupId as string);
    res.status(200).json({ status: 'success', data: creatives });
  } catch (error) {
    next(error);
  }
};

export const updateAdCreative = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { creativeId } = req.params;
    const creative = await CampaignsService.updateAdCreative(userId, creativeId as string, { ...adCreativeFields(req.body), status: 'draft', moderationStatus: 'pending_review' });
    res.status(200).json({ status: 'success', data: creative });
  } catch (error) {
    next(error);
  }
};

export const submitCreativeForReview = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user?.id;
    const { creativeId } = req.params;
    const creative = await CampaignsService.submitCreativeForReview(userId, creativeId as string);
    res.status(200).json({ status: 'success', data: creative });
  } catch (error) {
    next(error);
  }
};

const campaignFields = (input: any) => {
  const allowed = 'name objective budgetType totalBudget dailyBudget startDate endDate'.split(' ');
  if (!input || Object.keys(input).some(key => !allowed.includes(key))) {
    throw new ValidationError('Unexpected Campaign field');
  }
  return input;
};

const adGroupFields = (input: any) => {
  const allowed = 'name placements targeting budgetType dailyBudget lifetimeBudget bidStrategy billingEvent pacing startDate endDate'.split(' ');
  if (!input || Object.keys(input).some(key => !allowed.includes(key))) {
    throw new ValidationError('Unexpected AdGroup field');
  }
  return input;
};

const adCreativeFields = (input: any) => {
  const allowed = 'creativeType placementType mediaUrl thumbnailUrl caption headline ctaLabel destinationUrl deepLink durationSec aspectRatio'.split(' ');
  if (!input || Object.keys(input).some(key => !allowed.includes(key))) {
    throw new ValidationError('Unexpected AdCreative field');
  }
  return input;
};
