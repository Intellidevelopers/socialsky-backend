import { Types } from 'mongoose';
import { explore } from '../ranking/explore';
import { Router } from 'express';
import { query } from 'express-validator';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import { rateLimit } from '../../shared/middleware/rate-limit.middleware';
import { searchController } from './search.controller';

const router = Router();

router.use(authenticate);

router.get('/', rateLimit('global-search', 120, 60), validate([
  query('q').isString().isLength({ min: 1, max: 100 }),
  query('limit').optional().isInt({ min: 1, max: 25 }),
]), searchController.search);
router.get('/autocomplete', rateLimit('global-search:autocomplete', 180, 60), validate([
  query('q').optional().isString().isLength({ max: 100 }),
  query('limit').optional().isInt({ min: 1, max: 25 }),
]), searchController.autocomplete);
router.get('/explore', rateLimit('explore', 60, 60), async (req,res) => {
  const data = await explore(new Types.ObjectId((req as any).user.id));
  res.set('Cache-Control','private,no-store').json({ status:'success', data });
});
router.get('/trending', searchController.trending);
router.get('/recent', validate([query('limit').optional().isInt({ min: 1, max: 50 })]), searchController.recent);
router.delete('/recent', searchController.clearRecent);

export default router;
