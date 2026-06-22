import { Router } from 'express';
import * as AdvertiserController from './advertiser.controller';
import { authenticate } from '../../../shared/middleware/auth.middleware';

const router = Router();

router.post('/', authenticate, AdvertiserController.createAdvertiser);
router.get('/me', authenticate, AdvertiserController.getAdvertiser);
router.patch('/me', authenticate, AdvertiserController.updateAdvertiser);
router.post('/me/submit-verification', authenticate, AdvertiserController.submitVerification);

export default router;
