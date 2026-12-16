import { body } from 'express-validator';
import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import * as PrivacySafetyController from './privacy-safety.controller';
import { blockUserSchema, unblockUserSchema } from './privacy-safety.validation';

const router = Router();

router.get('/privacy', authenticate, PrivacySafetyController.getPrivacySettings);
router.patch('/privacy', authenticate, PrivacySafetyController.updatePrivacySettings);

router.get('/blocked-users', authenticate, PrivacySafetyController.getBlockedUsers);
router.post('/block-user', authenticate, validate(blockUserSchema), PrivacySafetyController.blockUser);
router.post('/unblock-user', authenticate, validate(unblockUserSchema), PrivacySafetyController.unblockUser);

router.get('/muted-words', authenticate, PrivacySafetyController.getMutedWords);
router.post('/mute-word', authenticate, validate([body('word').isString().trim().isLength({ min: 1, max: 100 })]), PrivacySafetyController.muteWord);
router.post('/unmute-word', authenticate, validate([body('word').isString().trim().isLength({ min: 1, max: 100 })]), PrivacySafetyController.unmuteWord);

export default router;
