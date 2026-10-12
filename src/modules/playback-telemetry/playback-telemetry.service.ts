import { Types } from 'mongoose';
import logger from '../../shared/logger';
import { PlaybackTelemetryInput } from './playback-telemetry.types';
import { playbackTelemetryRepository } from './playback-telemetry.repository';
import {
  recordPlaybackTelemetryAccepted,
  recordPlaybackTelemetryDuplicate,
  recordPlaybackTelemetryRejected,
} from './playback-telemetry.metrics';

const MAX_BATCH_EVENTS = 50;
const MAX_METADATA_BYTES = 4096;

const toObjectId = (id: string | Types.ObjectId) => new Types.ObjectId(id.toString());

export class PlaybackTelemetryService {
  async recordEvent(userId: string, input: PlaybackTelemetryInput) {
    const payload = this.toPayload(userId, input);

    try {
      const event = await playbackTelemetryRepository.create(payload);
      recordPlaybackTelemetryAccepted(input);
      return { event, duplicate: false };
    } catch (error: any) {
      if (error?.code === 11000 && input.eventId) {
        const event = await playbackTelemetryRepository.findByUserEventId(userId, input.eventId);
        recordPlaybackTelemetryDuplicate(input);
        return { event, duplicate: true };
      }
      recordPlaybackTelemetryRejected(input, error);
      throw error;
    }
  }

  async recordBatch(userId: string, inputs: PlaybackTelemetryInput[]) {
    const events = inputs.slice(0, MAX_BATCH_EVENTS).map((input) => this.toPayload(userId, input));

    try {
      const inserted = await playbackTelemetryRepository.insertMany(events);
      inputs.slice(0, inserted.length).forEach((input) => recordPlaybackTelemetryAccepted(input));
      return {
        accepted: inserted.length,
        duplicates: 0,
      };
    } catch (error: any) {
      if (error?.code === 11000 || error?.writeErrors) {
        const duplicateCount = Array.isArray(error?.writeErrors)
          ? error.writeErrors.filter((writeError: any) => writeError?.code === 11000).length
          : 0;
        const insertedCount = Number(error?.result?.insertedCount || error?.insertedDocs?.length || 0);
        logger.warn('Playback telemetry batch contained duplicate events:', { duplicateCount });
        inputs.slice(0, insertedCount).forEach((input) => recordPlaybackTelemetryAccepted(input));
        for (let index = 0; index < duplicateCount; index += 1) {
          recordPlaybackTelemetryDuplicate();
        }
        return {
          accepted: insertedCount,
          duplicates: duplicateCount,
        };
      }
      recordPlaybackTelemetryRejected(inputs[0], error);
      throw error;
    }
  }

  private toPayload(userId: string, input: PlaybackTelemetryInput) {
    return {
      user: toObjectId(userId),
      post: toObjectId(input.postId),
      eventType: input.eventType,
      sessionId: input.sessionId?.trim() || undefined,
      eventId: input.eventId?.trim() || undefined,
      playbackPositionMs: this.optionalNumber(input.playbackPositionMs),
      durationMs: this.optionalNumber(input.durationMs),
      startupLatencyMs: this.optionalNumber(input.startupLatencyMs),
      bufferDurationMs: this.optionalNumber(input.bufferDurationMs),
      rebufferCount: this.optionalNumber(input.rebufferCount),
      bitrate: this.optionalNumber(input.bitrate),
      rendition: input.rendition?.trim() || undefined,
      networkType: input.networkType?.trim() || undefined,
      cdnProvider: input.cdnProvider?.trim() || undefined,
      cdnLatencyMs: this.optionalNumber(input.cdnLatencyMs),
      errorCode: input.errorCode?.trim() || undefined,
      errorMessage: input.errorMessage?.trim() || undefined,
      playerState: input.playerState?.trim() || undefined,
      metadata: this.sanitizeMetadata(input.metadata),
      occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(),
    };
  }

  private optionalNumber(value: unknown) {
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? numberValue : undefined;
  }

  private sanitizeMetadata(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;

    const encoded = JSON.stringify(value);
    if (Buffer.byteLength(encoded, 'utf8') > MAX_METADATA_BYTES) {
      return {
        truncated: true,
        reason: `metadata exceeded ${MAX_METADATA_BYTES} bytes`,
      };
    }

    return value as Record<string, unknown>;
  }
}

export const playbackTelemetryService = new PlaybackTelemetryService();
