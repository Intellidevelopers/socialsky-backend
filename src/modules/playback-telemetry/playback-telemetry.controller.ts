import { Request, Response, NextFunction } from 'express';
import { sendCreated } from '../../shared/responses/api-response';
import { playbackTelemetryService } from './playback-telemetry.service';

export class PlaybackTelemetryController {
  recordEvent = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await playbackTelemetryService.recordEvent(userId, req.body);
      sendCreated(res, result, { message: 'Playback telemetry event recorded' });
    } catch (error) {
      next(error);
    }
  };

  recordBatch = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = (req as any).user.id;
      const result = await playbackTelemetryService.recordBatch(userId, req.body.events);
      sendCreated(res, result, { message: 'Playback telemetry batch recorded' });
    } catch (error) {
      next(error);
    }
  };
}

export const playbackTelemetryController = new PlaybackTelemetryController();
