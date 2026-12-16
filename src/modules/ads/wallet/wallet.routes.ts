import { Router } from 'express';
import * as WalletController from './wallet.controller';
import { authenticate } from '../../../shared/middleware/auth.middleware';

const router = Router();

router.get('/', authenticate, WalletController.getWallet);
router.get('/transactions', authenticate, WalletController.getWalletTransactions);

export default router;
