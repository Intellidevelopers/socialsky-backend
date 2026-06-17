import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import * as PrivacySafetyController from './privacy-safety.controller';
import { blockUserSchema, unblockUserSchema } from './privacy-safety.validation';

const router = Router();

router.use(authenticate);

router.get('/privacy', PrivacySafetyController.getPrivacySettings);
router.patch('/privacy', PrivacySafetyController.updatePrivacySettings);

router.get('/blocked-users', PrivacySafetyController.getBlockedUsers);
router.post('/block-user', validate(blockUserSchema), PrivacySafetyController.blockUser);
router.post('/unblock-user', validate(unblockUserSchema), PrivacySafetyController.unblockUser);

router.get('/muted-words', PrivacySafetyController.getMutedWords);
router.post('/mute-word', PrivacySafetyController.muteWord);
router.post('/unmute-word', PrivacySafetyController.unmuteWord);

export default router;
