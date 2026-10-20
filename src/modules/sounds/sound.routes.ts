import { Router } from 'express';
import { soundController } from './sound.controller';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { soundUpload } from '../../shared/middleware/upload.middleware';

const router = Router();

router.use(authenticate);

router.get('/', soundController.searchSounds);
router.get('/trending', soundController.getTrending);
router.post('/upload', soundUpload.single('file'), soundController.uploadOriginal);
router.get('/:id', soundController.getSoundById);

export default router;
