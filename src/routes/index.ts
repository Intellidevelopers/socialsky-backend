import { Router } from 'express';
import authRoutes  from '../modules/auth/auth.routes';
import postRoutes  from '../modules/posts/posts.routes';
import followRoutes from '../modules/follow/follow.routes';

const router = Router();

router.use('/auth',  authRoutes);
router.use('/posts', postRoutes);
router.use('/follows', followRoutes);

export default router;