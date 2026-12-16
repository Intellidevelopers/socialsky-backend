import { Types } from 'mongoose';
import { libraryPage } from '../posts/creator-library';
import { soundService } from './sound.service';
import { NotFoundError } from '../../shared/errors/app-error';
﻿import { Router } from 'express';
import { soundController } from './sound.controller';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { soundUpload } from '../../shared/middleware/upload.middleware';

const router = Router();

router.use(authenticate);

router.get('/', soundController.searchSounds);
router.get('/trending', soundController.getTrending);
router.post('/upload', soundUpload.single('file'), soundController.uploadOriginal);
router.get('/:id/posts', async (req, res) => {
  const viewer = new Types.ObjectId((req as any).user.id);
  const sound = await soundService.getSoundById(String(req.params.id));
  if (!sound || (sound.source === 'upload' && !viewer.equals(sound.owner))) throw new NotFoundError('Sound unavailable');
  const data = await libraryPage(viewer, req.query, sound._id);
  res.set('Cache-Control', 'private,no-store').json({ success: true, data });
});
router.get('/:id', soundController.getSoundById);

export default router;
