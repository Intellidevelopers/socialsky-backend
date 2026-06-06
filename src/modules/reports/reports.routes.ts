import { Router } from 'express';
import { reportController } from './reports.controller';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { body } from 'express-validator';
import { validate } from '../../shared/middleware/validate.middleware';

const router = Router();

router.use(authenticate);

router.post(
  '/',
  [
    body('targetType').isIn(['post', 'reel', 'comment', 'user']).withMessage('Invalid target type'),
    body('targetId').isMongoId().withMessage('Invalid target ID'),
    body('reason').trim().notEmpty().withMessage('Reason is required').isLength({ max: 100 }),
    body('description').optional().trim().isLength({ max: 1000 }),
  ],
  validate([]),
  reportController.createReport
);

router.get('/me', reportController.getUserReports);

export default router;
