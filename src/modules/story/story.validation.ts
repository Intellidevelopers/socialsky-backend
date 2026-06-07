import { body, param } from 'express-validator';

export const createStorySchema = [
  body('type').isIn(['image', 'video', 'text']).withMessage('Invalid story type'),
  body('text').optional().trim().isLength({ max: 500 }).withMessage('Text too long'),
  body('backgroundGradient').optional().isArray().withMessage('Invalid background gradient'),
  body('textColor').optional().isString().withMessage('Invalid text color'),
  body('duration').optional().isInt({ min: 1000, max: 60000 }).toInt().withMessage('Invalid duration'),
];

export const storyIdParamSchema = [
  param('storyId').isMongoId().withMessage('Invalid story ID'),
];

export const userIdParamSchema = [
  param('userId').isMongoId().withMessage('Invalid user ID'),
];

export const toggleNotificationsSchema = [
  param('creatorId').isMongoId().withMessage('Invalid creator ID'),
  body('enable').isBoolean().withMessage('Enable must be a boolean'),
];
