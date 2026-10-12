import { Router } from 'express';
import { shareController } from './share.controller';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { body, param } from 'express-validator';
import { validate } from '../../shared/middleware/validate.middleware';

const router = Router();

router.use(authenticate);

const shareTargetValidation = [
  body('type').isIn(['post', 'reel', 'profile']).withMessage('Invalid share type'),
  body('targetId').isMongoId().withMessage('Invalid target ID'),
  body('channel').optional().isIn(['chat', 'copy_link', 'external']).withMessage('Invalid share channel'),
];

router.get('/suggested-chats', shareController.getSuggestedChats);

router.post('/intent', validate(shareTargetValidation), shareController.trackIntent);

router.post('/completed', validate(shareTargetValidation), shareController.trackCompleted);

router.post(
  '/chat',
  validate([
    body('type').isIn(['post', 'reel', 'profile']).withMessage('Invalid share type'),
    body('targetId').isMongoId().withMessage('Invalid target ID'),
    body('chatIds').isArray({ min: 1 }).withMessage('At least one chat ID is required'),
    body('chatIds.*').isMongoId().withMessage('Invalid chat ID in list'),
    body('message').optional().isString().isLength({ max: 500 }),
  ]),
  shareController.shareToChat
);

router.get(
  '/link/:type/:id',
  validate([
    param('type').isIn(['post', 'reel', 'profile']).withMessage('Invalid type'),
    param('id').isMongoId().withMessage('Invalid ID'),
  ]),
  shareController.generateLink
);

export default router;
