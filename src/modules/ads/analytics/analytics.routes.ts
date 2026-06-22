import { Router } from 'express';
import * as AnalyticsController from './analytics.controller';
import { authenticate } from '../../../shared/middleware/auth.middleware';

const router = Router();

router.post('/events', AnalyticsController.recordDeliveryEvent);
router.get('/campaigns/:campaignId', authenticate, AnalyticsController.getCampaignAnalytics);
router.get('/wallet/spend', authenticate, AnalyticsController.getWalletSpendAnalytics);

export default router;
