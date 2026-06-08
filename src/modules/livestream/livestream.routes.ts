import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import { livestreamController } from './livestream.controller';
import {
  liveQueryValidation,
  liveCommentValidation,
  moderationValidation,
  sendGiftValidation,
  startLiveValidation,
  streamIdParamValidation,
} from './livestream.validation';

const router = Router();

router.use(authenticate);

router.get('/', validate(liveQueryValidation), livestreamController.getActiveLives);
router.post('/start', validate(startLiveValidation), livestreamController.startLive);

router.post('/:id/join', validate(streamIdParamValidation), livestreamController.joinLive);
router.post('/:id/leave', validate(streamIdParamValidation), livestreamController.leaveLive);
router.post('/:id/end', validate(streamIdParamValidation), livestreamController.endLive);

router.get('/:id/comments', validate(streamIdParamValidation), livestreamController.getComments);
router.post('/:id/comments', validate([...streamIdParamValidation, ...liveCommentValidation]), livestreamController.sendComment);
router.post('/:id/like', validate(streamIdParamValidation), livestreamController.likeLive);
router.post('/:id/gifts', validate([...streamIdParamValidation, ...sendGiftValidation]), livestreamController.sendGift);
router.get('/:id/leaderboard', validate(streamIdParamValidation), livestreamController.getLeaderboard);
router.post('/:id/moderation', validate([...streamIdParamValidation, ...moderationValidation]), livestreamController.moderate);

export default router;
