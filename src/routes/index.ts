import { Router } from 'express';
import authRoutes  from '../modules/auth/auth.routes';
import postRoutes  from '../modules/posts/posts.routes';
import followRoutes from '../modules/follow/follow.routes';
import notificationRoutes from '../modules/notifications/notifications.routes';
import chatRoutes from '../modules/chat/chat.routes';

const router = Router();

router.use('/auth',  authRoutes);
router.use('/posts', postRoutes);
router.use('/follows', followRoutes);
router.use('/notifications', notificationRoutes);
router.use('/chat', chatRoutes);

export default router;