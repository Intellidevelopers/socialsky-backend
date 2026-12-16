import { Router, RequestHandler } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { mediaSettings } from './media-settings.service';

const router = Router();

const handle: RequestHandler = async (req, res, next) => {
  try {
    const userId = (req as typeof req & { user: { id: string } }).user.id;
    const data = await mediaSettings(userId, req.method === 'PATCH' ? { body: req.body } : undefined);
    res.set('Cache-Control', 'private, no-store').json({ status: 'success', data });
  } catch (error) {
    next(error);
  }
};

router.get('/', authenticate, handle);
router.patch('/', authenticate, handle);
export default router;
