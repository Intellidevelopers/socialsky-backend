import { IPlaybackTelemetry } from './playback-telemetry.types';
import { PlaybackTelemetry } from './playback-telemetry.schema';

export class PlaybackTelemetryRepository {
  async create(payload: IPlaybackTelemetry) {
    return PlaybackTelemetry.create(payload);
  }

  async insertMany(payloads: IPlaybackTelemetry[]) {
    return PlaybackTelemetry.insertMany(payloads, { ordered: false, throwOnValidationError: true });
  }

  async findByUserEventId(userId: string, eventId: string) {
    return PlaybackTelemetry.findOne({ user: userId, eventId }).lean();
  }
}

export const playbackTelemetryRepository = new PlaybackTelemetryRepository();
