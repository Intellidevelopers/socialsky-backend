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
router.get('/trending', searchController.trending);
router.get('/recent', validate([query('limit').optional().isInt({ min: 1, max: 50 })]), searchController.recent);
router.delete('/recent', searchController.clearRecent);

export default router;
