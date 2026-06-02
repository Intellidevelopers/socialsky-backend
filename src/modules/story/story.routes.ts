import { Router } from 'express';
import { storyController } from './story.controller';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import { postUpload } from '../../shared/middleware/upload.middleware';
import {
  createStorySchema,
  storyIdParamSchema,
  userIdParamSchema,
} from './story.validation';

const router = Router();

router.use(authenticate);

router.post(
  '/',
  postUpload.single('file'),
  validate(createStorySchema),
  storyController.createStory
);

router.get('/', storyController.getStories);

router.post(
  '/:storyId/seen',
  validate(storyIdParamSchema),
  storyController.markAsSeen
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
