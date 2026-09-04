import { Router } from 'express';
import { soundController } from './sound.controller';
import { authenticate } from '../../shared/middleware/auth.middleware';

const router = Router();

router.use(authenticate);

router.get('/', soundController.searchSounds);
router.get('/trending', soundController.getTrending);
router.get('/:id', soundController.getSoundById);

export default router;
