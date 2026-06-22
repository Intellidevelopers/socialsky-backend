import { Router } from 'express';
import * as CampaignsController from './campaigns.controller';
import { authenticate } from '../../../shared/middleware/auth.middleware';

const router = Router();

// Campaign routes
router.post('/', authenticate, CampaignsController.createCampaign);
router.get('/', authenticate, CampaignsController.getCampaigns);
router.get('/:campaignId', authenticate, CampaignsController.getCampaign);
router.patch('/:campaignId', authenticate, CampaignsController.updateCampaign);
router.post('/:campaignId/pause', authenticate, CampaignsController.pauseCampaign);
router.post('/:campaignId/resume', authenticate, CampaignsController.resumeCampaign);
router.post('/:campaignId/submit-review', authenticate, CampaignsController.submitCampaignForReview);

// Ad Group routes
router.post('/:campaignId/ad-groups', authenticate, CampaignsController.createAdGroup);
router.get('/:campaignId/ad-groups', authenticate, CampaignsController.getAdGroups);
router.patch('/ad-groups/:adGroupId', authenticate, CampaignsController.updateAdGroup);

// Ad Creative routes
router.post('/ad-groups/:adGroupId/creatives', authenticate, CampaignsController.createAdCreative);
router.get('/ad-groups/:adGroupId/creatives', authenticate, CampaignsController.getAdCreatives);
router.patch('/creatives/:creativeId', authenticate, CampaignsController.updateAdCreative);
router.post('/creatives/:creativeId/submit-review', authenticate, CampaignsController.submitCreativeForReview);

export default router;
