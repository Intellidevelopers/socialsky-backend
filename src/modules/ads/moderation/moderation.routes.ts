import { Router } from 'express';
import * as ModerationController from './moderation.controller';
import { authenticate } from '../../../shared/middleware/auth.middleware';

const router = Router();

// Advertiser moderation
router.get('/advertisers/pending', authenticate, ModerationController.getPendingAdvertisers);
router.post('/advertisers/:advertiserId/approve', authenticate, ModerationController.approveAdvertiser);
router.post('/advertisers/:advertiserId/reject', authenticate, ModerationController.rejectAdvertiser);

// Campaign moderation
router.get('/campaigns/pending', authenticate, ModerationController.getPendingCampaigns);
router.post('/campaigns/:campaignId/approve', authenticate, ModerationController.approveCampaign);
router.post('/campaigns/:campaignId/reject', authenticate, ModerationController.rejectCampaign);

// Creative moderation
router.get('/creatives/pending', authenticate, ModerationController.getPendingCreatives);
router.post('/creatives/:creativeId/approve', authenticate, ModerationController.approveCreative);
router.post('/creatives/:creativeId/reject', authenticate, ModerationController.rejectCreative);
router.post('/creatives/:creativeId/request-changes', authenticate, ModerationController.requestCreativeChanges);

export default router;
