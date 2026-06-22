import { Router } from 'express';
import * as WalletController from './wallet.controller';
import { authenticate } from '../../../shared/middleware/auth.middleware';

const router = Router();

router.get('/', authenticate, WalletController.getWallet);
router.get('/transactions', authenticate, WalletController.getWalletTransactions);
router.post('/fund/initiate', authenticate, WalletController.initiateWalletFunding);
router.get('/fund/verify/:reference', authenticate, WalletController.verifyWalletFunding);

export default router;
