import { Router } from 'express';
import advertiserRoutes from './advertiser/advertiser.routes';
import walletRoutes from './wallet/wallet.routes';
import campaignsRoutes from './campaigns/campaigns.routes';
import analyticsRoutes from './analytics/analytics.routes';
import moderationRoutes from './moderation/moderation.routes';

const router = Router();

// Advertiser routes
router.use('/advertisers', advertiserRoutes);

// Ads routes (wallet, campaigns, etc.)
router.use('/wallet', walletRoutes);
router.use('/campaigns', campaignsRoutes);
router.use('/analytics', analyticsRoutes);

// Admin moderation routes
router.use('/admin/moderation', moderationRoutes);

export default router;
