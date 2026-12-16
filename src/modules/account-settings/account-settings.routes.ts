import { Router, RequestHandler } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { accountDetails, advertising, balance, clearLocation, listLocation, managedPosts } from './account-settings.service';
import { changeAudience, defaultAudience } from './audience';

const router = Router();
router.use(authenticate);

const respond = (read: (id: string, cursor: unknown, body: unknown) => Promise<unknown>): RequestHandler =>
  async (req, res, next) => {
    try {
      const { id } = (req as typeof req & { user: { id: string } }).user;
      const data = await read(id, req.query.cursor, req.body);
      res.set('Cache-Control', 'private, no-store').json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  };

router.get('/', respond(accountDetails));
router.get('/audience', respond(async id => ({ audience: await defaultAudience(id) })));
router.patch('/audience', respond(async (id, _, body) => ({ audience: await changeAudience(id, body) })));
router.patch('/location', respond((id, _, body) => listLocation(id, body)));
router.delete('/location', respond(clearLocation));
router.get('/posts', respond(managedPosts));
router.get('/balance', respond(balance));
router.get('/ads', respond(advertising));
export default router;
