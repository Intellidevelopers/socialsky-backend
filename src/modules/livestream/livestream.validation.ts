import { body, param, query } from 'express-validator';

export const startLiveValidation = [
  body('title').isString().trim().isLength({ min: 3, max: 120 }),
  body('description').optional().isString().trim().isLength({ max: 1000 }),
  body('category').optional().isString().trim().isLength({ max: 80 }),
  body('thumbnail').optional().isURL(),
  body('isRecorded').optional().isBoolean(),
];

export const liveQueryValidation = [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 50 }),
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('category').optional().isString().trim().isLength({ max: 80 }),
  query('sort').optional().isIn(['trending', 'viewed', 'newest']),
];

export const streamIdValidation = [
  param('id').isMongoId(),
];

export const streamIdParamValidation = [
  param('id').isMongoId(),
];

export const sendGiftValidation = [
  body('giftId').isMongoId(),
  body('quantity').optional().isInt({ min: 1, max: 100 }),
];

export const liveCommentValidation = [
  body('message').isString().trim().isLength({ min: 1, max: 300 }),
];

export const moderationValidation = [
  body('targetUser').optional().isMongoId(),
  body('action').isIn(['mute', 'ban', 'kick', 'slow_mode', 'moderator', 'blocked_word']),
  body('reason').optional().isString().trim().isLength({ max: 300 }),
  body('durationSeconds').optional().isInt({ min: 0, max: 604800 }),
  body('word').optional().isString().trim().isLength({ max: 80 }),
];
