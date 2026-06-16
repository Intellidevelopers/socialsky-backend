import { Router } from 'express';
import { param, query } from 'express-validator';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import { rateLimit } from '../../shared/middleware/rate-limit.middleware';
import { hashtagController } from './hashtag.controller';

const router = Router();

router.use(authenticate);

router.get('/search', rateLimit('hashtags:search', 120, 60), validate([
  query('q').optional().isString().isLength({ max: 80 }),
  query('limit').optional().isInt({ min: 1, max: 50 }),
]), hashtagController.search);

router.get('/trending', validate([query('limit').optional().isInt({ min: 1, max: 50 })]), hashtagController.trending);

router.get('/:tag/feed', validate([
  param('tag').isString().isLength({ min: 1, max: 80 }),
  query('cursor').optional().isMongoId(),
  query('limit').optional().isInt({ min: 1, max: 50 }),
]), hashtagController.feed);

router.post('/:tag/follow', validate([param('tag').isString().isLength({ min: 1, max: 80 })]), hashtagController.follow);
router.delete('/:tag/follow', validate([param('tag').isString().isLength({ min: 1, max: 80 })]), hashtagController.unfollow);

export default router;
