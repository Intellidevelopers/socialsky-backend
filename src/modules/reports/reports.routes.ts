import { Router } from 'express';
import { reportController } from './reports.controller';
import { appealReport, decideReport, pendingReports } from './triage.service';
import { authenticate, requireStaff } from '../../shared/middleware/auth.middleware';
import { body, param } from 'express-validator';
import { validate } from '../../shared/middleware/validate.middleware';

const router = Router();

router.use(authenticate);

router.post(
  '/',
  [
    body('targetType').isIn(['post', 'reel', 'comment', 'user']).withMessage('Invalid target type'),
    body('targetId').isString().isMongoId().withMessage('Invalid target ID'),
    body('reason').isString().trim().notEmpty().withMessage('Reason is required').isLength({ max: 100 }),
    body('description').optional().trim().isLength({ max: 1000 }),
  ],
  validate([]),
  reportController.createReport
);

router.get('/me', reportController.getUserReports);

router.post('/:id/appeal', validate([
  param('id').isMongoId(), body('reason').isString().trim().isLength({ min: 1, max: 1000 }),
]), async (req, res) => {
  const data = await appealReport((req as any).user.id, String(req.params.id), req.body.reason);
  res.json({ status: 'success', data });
});

router.get('/admin/pending', requireStaff, async (_req, res) => {
  res.json({ status: 'success', data: await pendingReports() });
});

router.post('/admin/:id/decision', requireStaff, validate([
  param('id').isMongoId(),
  body('status').isString().isIn(['resolved','dismissed']),
  body('decision').isString().trim().isLength({ min: 1, max: 1000 }),
]), async (req, res) => {
  const data = await decideReport((req as any).user.id, String(req.params.id), req.body.decision, req.body.status);
  res.json({ status: 'success', data });
});

export default router;
