import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { giftsController } from './gifts.controller';

const router = Router();

router.use(authenticate);
router.get('/', giftsController.getGifts);

export default router;
