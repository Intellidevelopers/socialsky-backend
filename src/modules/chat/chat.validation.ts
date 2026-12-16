import { body, query, param } from 'express-validator';

export const sendMessageSchema = [
  body().custom((value, { req }) => {
    if (!req.body.chatId && !req.body.recipientId) {
      throw new Error('Either chatId or recipientId must be provided');
    }
    return true;
  }),
  body('chatId').optional().isMongoId().withMessage('Invalid chat ID'),
  body('recipientId').optional().isMongoId().withMessage('Invalid recipient ID'),
  body('text').optional().trim().isLength({ max: 1000 }).withMessage('Message too long'),
  body('replyToId').optional().isMongoId().withMessage('Invalid reply message ID'),
  body('forwardFromMessageId').optional().isMongoId().withMessage('Invalid forward message ID'),
  body('tempId').optional().isString().withMessage('Invalid temp ID'),
  body('metadata').optional().custom((value) => {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (!parsed || !['post', 'reel', 'profile', 'story'].includes(parsed.shareType) || typeof parsed.shareTargetId !== 'string' || !/^[0-9a-f]{24}$/i.test(parsed.shareTargetId)) throw new Error('Invalid share metadata');
    if (parsed.shareType === 'story' && !['reply', 'like'].includes(parsed.storyAction)) throw new Error('Invalid story interaction metadata');
    return true;
  }),
];

export const chatQuerySchema = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 50 }).toInt(),
  query('cursor').optional().isString().trim().isLength({ min: 1, max: 500 }),
];

export const messageQuerySchema = [
  param('chatId').isMongoId().withMessage('Invalid chat ID'),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('cursor').optional().isString().trim().isLength({ min: 1, max: 500 }),
];

export const messageIdParamSchema = [
  param('messageId').isMongoId().withMessage('Invalid message ID'),
];

export const reactToMessageSchema = [
  body('emoji').trim().notEmpty().withMessage('Emoji is required'),
];

export const editMessageSchema = [
  body('text').trim().notEmpty().withMessage('Message text is required').isLength({ max: 1000 }).withMessage('Message too long'),
];

export const chatIdParamSchema = [
  param('chatId').isMongoId().withMessage('Invalid chat ID'),
];

export const recipientIdParamSchema = [
  param('recipientId').isMongoId().withMessage('Invalid recipient ID'),
];
