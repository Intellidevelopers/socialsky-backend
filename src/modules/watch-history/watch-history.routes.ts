import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import * as WatchHistoryController from './watch-history.controller';

const router = Router();

router.use(authenticate);

router.get('/watch-history', WatchHistoryController.getWatchHistory);
router.post('/watch-history', WatchHistoryController.addToWatchHistory);
router.delete('/watch-history/:historyItemId', WatchHistoryController.removeFromWatchHistory);
router.delete('/watch-history', WatchHistoryController.clearWatchHistory);

export default router;
