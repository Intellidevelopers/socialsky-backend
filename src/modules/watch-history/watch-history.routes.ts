import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import * as WatchHistoryController from './watch-history.controller';

const router = Router();

router.get('/watch-history', authenticate, WatchHistoryController.getWatchHistory);
router.post('/watch-history', authenticate, WatchHistoryController.addToWatchHistory);
router.delete('/watch-history/:historyItemId', authenticate, WatchHistoryController.removeFromWatchHistory);
router.delete('/watch-history', authenticate, WatchHistoryController.clearWatchHistory);

export default router;
