import { Router } from 'express';
import authRoutes  from '../modules/auth/auth.routes';
import postRoutes  from '../modules/posts/posts.routes';
import followRoutes from '../modules/follow/follow.routes';
import notificationRoutes from '../modules/notifications/notifications.routes';
import chatRoutes from '../modules/chat/chat.routes';
import storyRoutes from '../modules/story/story.routes';
import shareRoutes from '../modules/share/share.routes';
import reportRoutes from '../modules/reports/reports.routes';
import livestreamRoutes from '../modules/livestream/livestream.routes';
import giftRoutes from '../modules/gifts/gifts.routes';
import walletRoutes from '../modules/wallet/wallet.routes';

const router = Router();

router.use('/auth',  authRoutes);
router.use('/users', authRoutes); // Shared with auth for profile/username checks
router.use('/posts', postRoutes);
router.use('/follows', followRoutes);
router.use('/notifications', notificationRoutes);
router.use('/chat', chatRoutes);
router.use('/stories', storyRoutes);
router.use('/share', shareRoutes);
router.use('/reports', reportRoutes);
router.use('/live', livestreamRoutes);
router.use('/gifts', giftRoutes);
router.use('/wallet', walletRoutes);

export default router;
