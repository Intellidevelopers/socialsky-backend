import { validVideoEdit } from './video-edit';
import { body, query, param } from 'express-validator';

const videoEditRule = () => body('videoEdit').optional().customSanitizer(v => {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return null; }
}).custom((value, { req }) => req.body.mediaType === 'video' && validVideoEdit(value))
  .withMessage('Choose up to 40 seconds and a cover inside the clip');

const audioSettingsRule = () => body('audioSettings').optional().customSanitizer(value => {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return null; }
}).custom(value => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.entries(value).every(([key, volume]) =>
    ['originalAudioVolume', 'soundVolume'].includes(key) &&
    typeof volume === 'number' && Number.isFinite(volume) && volume >= 0 && volume <= 1))
  .withMessage('Audio volumes must be numbers between 0 and 1');

const visibilityEnum = ['public', 'friends', 'private'];
const mediaTypeEnum = ['image', 'video', 'text'];
const backgroundEnum = ['sunset', 'ocean', 'emerald', 'neon', 'gold', 'purple', 'blue', 'pink'];

export const createPostSchema = [
  body('text').optional().trim().isLength({ max: 2000 }).withMessage('Text too long'),
  body('mediaType').isIn(mediaTypeEnum).withMessage('Invalid media type'),
  body('isReel')
    .optional()
    .customSanitizer((v) => v === 'true' || v === true)
    .isBoolean()
    .withMessage('isReel must be a boolean'),
  body('soundId').optional().isMongoId().withMessage('Invalid sound ID'),
  videoEditRule(),
  audioSettingsRule(),
  body('textOverlays').optional().customSanitizer((v) => {
    if (typeof v === 'string') {
      try { return JSON.parse(v); } catch { return []; }
    }
    return v;
  }),
  body('textTemplateId').optional().trim().isString(),
  body('textStyle').optional().customSanitizer((v) => {
    if (typeof v === 'string') { try { return JSON.parse(v); } catch { return null; } }
    return v;
  }).custom((v) => v === null || (typeof v === 'object' && !Array.isArray(v))).withMessage('Invalid text style'),
  body('visibility').optional().isIn(visibilityEnum).withMessage('Invalid visibility'),
  body('allowComments')
    .optional()
    .customSanitizer((v) => v === 'true' || v === true)
    .isBoolean()
    .withMessage('allowComments must be a boolean'),
  body('background').optional().trim().isIn(backgroundEnum).withMessage('Invalid background'),
];

export const signedUploadSchema = [
  body('fileName').trim().notEmpty().withMessage('fileName is required'),
  body('contentType').trim().notEmpty().withMessage('contentType is required'),
  body('mediaType').isIn(['image', 'video']).withMessage('mediaType must be image or video'),
];

export const completeSignedUploadSchema = [
  body('isReel').optional().isBoolean().toBoolean(),
  body('storageKey').trim().notEmpty().withMessage('storageKey is required'),
  body('fileName').trim().notEmpty().withMessage('fileName is required'),
  body('contentType').trim().notEmpty().withMessage('contentType is required'),
  body('mediaType').isIn(['image', 'video']).withMessage('mediaType must be image or video'),
  body('text').optional().trim().isLength({ max: 2000 }).withMessage('Text too long'),
  body('soundId').optional().isMongoId().withMessage('Invalid sound ID'),
  videoEditRule(),
  audioSettingsRule(),
  body('textOverlays').optional().customSanitizer((v) => {
    if (typeof v === 'string') {
      try { return JSON.parse(v); } catch { return []; }
    }
    return v;
  }),
  body('textTemplateId').optional().trim().isString(),
  body('textStyle').optional().customSanitizer((v) => {
    if (typeof v === 'string') { try { return JSON.parse(v); } catch { return null; } }
    return v;
  }).custom((v) => v === null || (typeof v === 'object' && !Array.isArray(v))).withMessage('Invalid text style'),
  body('visibility').optional().isIn(visibilityEnum).withMessage('Invalid visibility'),
  body('allowComments')
    .optional()
    .customSanitizer((v) => v === 'true' || v === true)
    .isBoolean()
    .withMessage('allowComments must be a boolean'),
  body('background').optional().trim().isIn(backgroundEnum).withMessage('Invalid background'),
  body('duration').optional().isFloat({ min: 0, max: 600 }).toFloat()
    .custom((duration, { req }) => duration <= 40 || validVideoEdit(req.body.videoEdit)),
  body('thumbnailUrl').optional().isString().trim(),
  body('thumbnails').optional(),
];

export const globalFeedParamSchema = [
  param('type').isIn(['trending', 'recommended', 'new']).withMessage('Invalid global feed type'),
];

export const updatePostSchema = [
  body('text').optional().trim().isLength({ max: 2000 }).withMessage('Text too long'),
  body('visibility').optional().isIn(visibilityEnum).withMessage('Invalid visibility'),
  body('allowComments')
    .optional()
    .customSanitizer((v) => v === 'true' || v === true)
    .isBoolean()
    .withMessage('allowComments must be a boolean'),
];

export const createCommentSchema = [
  body('text').trim().notEmpty().withMessage('Comment cannot be empty').isLength({ max: 300 }).withMessage('Comment too long'),
];

export const createReplySchema = [
  body('text').trim().notEmpty().withMessage('Reply cannot be empty').isLength({ max: 300 }).withMessage('Reply too long'),
  body('mentionedUserId').optional().isMongoId().withMessage('Invalid user ID'),
  body('replyId').optional().isMongoId().withMessage('Invalid reply ID'),
];

export const feedQuerySchema = [
  query('page')
    .default(1)
    .isInt({ min: 1 })
    .withMessage('page must be an integer greater than or equal to 1')
    .toInt(),
  query('cursor').optional().isString().withMessage('cursor must be a string').trim(),
  query('limit')
    .default(10)
    .isInt({ min: 1, max: 50 })
    .withMessage('limit must be an integer between 1 and 50')
    .toInt(),
  query('reelsOnly')
    .optional()
    .customSanitizer((v) => v === 'true' || v === true),
  query('postId').optional().isMongoId().withMessage('Invalid postId'),
];

export const postIdParamSchema = [
  param('id').isMongoId().withMessage('Invalid post ID'),
];

export const recordViewSchema = [
  body('watchDurationMs').optional().isFloat({ min: 0 }).toFloat(),
  body('visibleMs').optional().isFloat({ min: 0 }).toFloat(),
  body('completed').optional().isBoolean().toBoolean(),
  body('source').optional().isString().trim().isLength({ max: 80 }),
  body('sessionId').optional().isString().trim().isLength({ max: 120 }),
];

export const commentParamSchema = [
  param('id').isMongoId().withMessage('Invalid post ID'),
  param('cId').isMongoId().withMessage('Invalid comment ID'),
];

export const replyParamSchema = [
  param('id').isMongoId().withMessage('Invalid post ID'),
  param('cId').isMongoId().withMessage('Invalid comment ID'),
  param('rId').isMongoId().withMessage('Invalid reply ID'),
];

export const createReportSchema = [
  body('reason').trim().notEmpty().withMessage('Reason is required').isLength({ max: 100 }).withMessage('Reason too long'),
  body('description').optional().trim().isLength({ max: 1000 }).withMessage('Description too long'),
];
