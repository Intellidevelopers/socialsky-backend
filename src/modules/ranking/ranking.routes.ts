import { Router } from 'express';
import { observeHomeBytes } from './home.metrics';
import { rankingController } from './ranking.controller';
import { authenticate } from '../../shared/middleware/auth.middleware';

const router = Router();

router.use(authenticate);

// Home feed variants
router.get('/for-you', observeHomeBytes('ranking'), rankingController.getForYou);
router.get('/following', rankingController.getFollowing);

// Recommendations
router.get('/recommendations/creators', rankingController.getRecommendedCreators);
router.delete('/recommendations/creators/:creatorId', rankingController.dismissRecommendedCreator);
router.get('/recommendations/content/:postId', rankingController.getRecommendedContent);

export default router;
