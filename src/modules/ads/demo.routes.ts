import { Router } from 'express';
import { seedDemoAdsData } from './demo.controller';

const router = Router();

router.post('/seed-demo', seedDemoAdsData);

export default router;
