import { body } from 'express-validator';
import { PLAYBACK_EVENT_TYPES, PLAYBACK_OUTCOMES } from './playback-telemetry.types';

const optionalNonNegativeNumber = (field: string) =>
  body(field).optional().isFloat({ min: 0, max: 1_000_000_000 }).toFloat();

const eventBody = (prefix = '') => [
  body(`${prefix}postId`).isMongoId().withMessage('postId must be a valid MongoDB ObjectID'),
  body(`${prefix}eventType`).isIn(PLAYBACK_EVENT_TYPES).withMessage('Invalid playback event type'),
  body(`${prefix}sessionId`).optional().isString().trim().matches(/^[a-zA-Z0-9_:-]{1,120}$/),
  body(`${prefix}eventId`).optional().isString().trim().matches(/^[a-zA-Z0-9_:-]{1,160}$/),
  body(prefix + 'watchDurationMs').optional().isInt({ min: 0, max: 86_400_000 }).toInt(),
  body(prefix + 'outcome').optional().isIn(PLAYBACK_OUTCOMES),
  optionalNonNegativeNumber(`${prefix}playbackPositionMs`),
  optionalNonNegativeNumber(`${prefix}durationMs`),
  optionalNonNegativeNumber(`${prefix}startupLatencyMs`),
  optionalNonNegativeNumber(`${prefix}bufferDurationMs`),
  optionalNonNegativeNumber(`${prefix}rebufferCount`),
  optionalNonNegativeNumber(`${prefix}bitrate`),
  optionalNonNegativeNumber(`${prefix}cdnLatencyMs`),
  body(`${prefix}rendition`).optional().isString().trim().isLength({ max: 80 }),
  body(`${prefix}networkType`).optional().isString().trim().isLength({ max: 80 }),
  body(`${prefix}cdnProvider`).optional().isString().trim().isLength({ max: 80 }),
  body(`${prefix}errorCode`).optional().isString().trim().isLength({ max: 120 }),
  body(`${prefix}errorMessage`).optional().isString().trim().isLength({ max: 500 }),
  body(`${prefix}playerState`).optional().isString().trim().isLength({ max: 80 }),
  body(`${prefix}metadata`).optional().custom((value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('metadata must be an object');
    }
    if (Buffer.byteLength(JSON.stringify(value), 'utf8') > 4096) throw new Error('metadata too large');
    return true;
  }),
  body(`${prefix}occurredAt`).optional().isISO8601().toDate(),
];

export const recordPlaybackEventValidation = eventBody();

export const recordPlaybackBatchValidation = [
  body('events').isArray({ min: 1, max: 50 }).withMessage('events must contain 1 to 50 items'),
  ...eventBody('events.*.'),
];
