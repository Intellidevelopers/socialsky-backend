import { Router } from 'express';
import { query } from 'express-validator';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import { rateLimit } from '../../shared/middleware/rate-limit.middleware';
import { mentionController } from './mention.controller';

const router = Router();

router.use(authenticate);
router.get(
  '/autocomplete',
  rateLimit('mentions:autocomplete', 120, 60),
  validate([query('q').optional().isString().isLength({ max: 30 }), query('limit').optional().isInt({ min: 1, max: 20 })]),
  mentionController.autocomplete
);

export default router;
