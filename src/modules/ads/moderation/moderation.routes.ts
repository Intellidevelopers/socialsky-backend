import { Router } from 'express';
import * as ModerationController from './moderation.controller';
import { authenticate, requireCapability } from '../../../shared/middleware/auth.middleware';

const router = Router();
router.use(authenticate, requireCapability('ads:moderate'));

// Advertiser moderation
router.get('/advertisers/pending', ModerationController.getPendingAdvertisers);
router.post('/advertisers/:advertiserId/approve', ModerationController.approveAdvertiser);
router.post('/advertisers/:advertiserId/reject', ModerationController.rejectAdvertiser);

// Campaign moderation
router.get('/campaigns/pending', ModerationController.getPendingCampaigns);
router.post('/campaigns/:campaignId/approve', ModerationController.approveCampaign);
router.post('/campaigns/:campaignId/reject', ModerationController.rejectCampaign);

// Creative moderation
router.get('/creatives/pending', ModerationController.getPendingCreatives);
router.post('/creatives/:creativeId/approve', ModerationController.approveCreative);
router.post('/creatives/:creativeId/reject', ModerationController.rejectCreative);
router.post('/creatives/:creativeId/request-changes', ModerationController.requestCreativeChanges);

export default router;
