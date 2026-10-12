import { Router } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { validate } from '../../shared/middleware/validate.middleware';
import { playbackTelemetryController } from './playback-telemetry.controller';
import {
  recordPlaybackBatchValidation,
  recordPlaybackEventValidation,
} from './playback-telemetry.validation';

const router = Router();

router.use(authenticate);

router.post('/events', validate(recordPlaybackEventValidation), playbackTelemetryController.recordEvent);
router.post('/events/batch', validate(recordPlaybackBatchValidation), playbackTelemetryController.recordBatch);

export default router;
