import { Router } from 'express';
import { storyController } from './story.controller';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import { postUpload } from '../../shared/middleware/upload.middleware';
import {
  createStorySchema,
  storyIdParamSchema,
  storyInteractionSchema,
  userIdParamSchema,
  toggleNotificationsSchema,
} from './story.validation';

const router = Router();

router.use(authenticate);

router.post(
  '/',
  postUpload.any(),
  validate(createStorySchema),
  storyController.createStory
);

router.get('/', storyController.getStories);
router.get('/archived', storyController.getArchivedStories);

router.post(
  '/:storyId/seen',
  validate(storyIdParamSchema),
  storyController.markAsSeen
);

router.post(
  '/:storyId/interactions',
  validate(storyInteractionSchema),
  storyController.sendInteraction
);

router.post(
  '/:storyId/archive',
  validate(storyIdParamSchema),
  storyController.archiveStory
);

router.post(
  '/:storyId/unarchive',
  validate(storyIdParamSchema),
  storyController.unarchiveStory
);

router.post(
  '/notifications/:creatorId',
  validate(toggleNotificationsSchema),
  storyController.toggleNotifications
);

router.delete(
  '/:storyId',
  validate(storyIdParamSchema),
  storyController.deleteStory
);

router.get(
  '/user/:userId/check',
  validate(userIdParamSchema),
  storyController.checkUserStories
);

export default router;
