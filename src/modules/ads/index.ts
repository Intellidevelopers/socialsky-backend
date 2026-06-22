import { Router } from 'express';
import advertiserRoutes from './advertiser/advertiser.routes';
import walletRoutes from './wallet/wallet.routes';
import campaignsRoutes from './campaigns/campaigns.routes';
import analyticsRoutes from './analytics/analytics.routes';
import deliveryRoutes from './delivery/delivery.routes';
import moderationRoutes from './moderation/moderation.routes';
import demoRoutes from './demo.routes';

const router = Router();

// Demo route (for seeding test data)
router.use('/demo', demoRoutes);

// Advertiser routes
router.use('/advertisers', advertiserRoutes);

// Ads routes (wallet, campaigns, etc.)
router.use('/wallet', walletRoutes);
router.use('/campaigns', campaignsRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/delivery', deliveryRoutes);

// Admin moderation routes
router.use('/admin/moderation', moderationRoutes);

export default router;
