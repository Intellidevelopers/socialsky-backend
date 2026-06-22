import { Router } from 'express';
import * as DeliveryController from './delivery.controller';

const router = Router();

router.get('/feed', DeliveryController.getFeedAd);
router.get('/reel', DeliveryController.getReelAd);

export default router;
