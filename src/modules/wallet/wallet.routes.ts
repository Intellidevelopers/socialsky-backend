import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { walletController } from './wallet.controller';

const router = Router();

router.use(authenticate);
router.get('/', walletController.getWallet);

export default router;
