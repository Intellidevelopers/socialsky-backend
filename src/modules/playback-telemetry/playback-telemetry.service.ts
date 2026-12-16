import { Types } from 'mongoose';
import { PlaybackTelemetryInput } from './playback-telemetry.types';
import { playbackTelemetryRepository } from './playback-telemetry.repository';
import {
  recordPlaybackTelemetryAccepted,
  recordPlaybackTelemetryDuplicate,
  recordPlaybackTelemetryRejected,
} from './playback-telemetry.metrics';

const safeLabel = (value?: string) => value && /^[\w:.-]{1,80}$/.test(value) ? value : undefined;

export class PlaybackTelemetryService {
  async recordEvent(userId: string, input: PlaybackTelemetryInput) {
    const payload = this.toPayload(userId, input);
    try {
      const event = await playbackTelemetryRepository.create(payload);
      recordPlaybackTelemetryAccepted(input);
      return { event, duplicate: false };
    } catch (error: any) {
      if (error?.code === 11000 && payload.eventId) {
        const event = await playbackTelemetryRepository.findByUserEventId(userId, payload.eventId);
        if (event) {
          recordPlaybackTelemetryDuplicate();
          return { event, duplicate: true };
        }
      }
      recordPlaybackTelemetryRejected(input, error);
      throw error;
    }
  }

  async recordBatch(userId: string, inputs: PlaybackTelemetryInput[]) {
    if (inputs.length < 1 || inputs.length > 50) throw new RangeError('Invalid playback batch size');
    const events = inputs.map(input => this.toPayload(userId, input));
    try {
      await playbackTelemetryRepository.insertMany(events);
      inputs.forEach(recordPlaybackTelemetryAccepted);
      return { accepted: events.length, duplicates: 0 };
    } catch (error: any) {
      // Unordered inserts can accept any subset. Match preassigned IDs rather
      // than assuming successes are the first N rows. Do not swallow outages.
      const inserted = new Set<string>((error?.insertedDocs ?? []).map((doc: any) => String(doc._id)));
      const duplicates = new Set<number>();
      for (const failure of error?.writeErrors ?? []) {
        if ((failure.code ?? failure.err?.code) === 11000 && events[failure.index]?.eventId) duplicates.add(failure.index);
      }
      let accepted = 0;
      let rejected = 0;
      events.forEach((event, index) => {
        if (inserted.has(String(event._id))) {
          recordPlaybackTelemetryAccepted(inputs[index]);
          accepted++;
        } else if (duplicates.has(index)) recordPlaybackTelemetryDuplicate();
        else {
          recordPlaybackTelemetryRejected(inputs[index], error);
          rejected++;
        }
      });
      if (rejected || !duplicates.size) throw error;
      return { accepted, duplicates: duplicates.size };
    }
  }

  private toPayload(userId: string, input: PlaybackTelemetryInput) {
    // Explicit allowlist: older clients include a signed asset URL in source
    // and send native errors that can contain paths, headers or query strings.
    const { platform, surface } = input.metadata ?? {};
    return {
      _id: new Types.ObjectId(),
      user: new Types.ObjectId(userId),
      post: new Types.ObjectId(input.postId),
      eventType: input.eventType,
      sessionId: safeLabel(input.sessionId),
      eventId: input.eventId?.trim() || new Types.ObjectId().toString(),
      playbackPositionMs: input.playbackPositionMs,
      durationMs: input.durationMs,
      startupLatencyMs: input.startupLatencyMs,
      bufferDurationMs: input.bufferDurationMs,
      rebufferCount: input.rebufferCount,
      watchDurationMs: input.eventType === 'VIDEO_SESSION_ENDED' ? input.watchDurationMs : undefined,
      outcome: input.eventType === 'VIDEO_SESSION_ENDED' ? input.outcome : undefined,
      bitrate: input.bitrate,
      rendition: safeLabel(input.rendition),
      networkType: safeLabel(input.networkType),
      cdnProvider: safeLabel(input.cdnProvider),
      cdnLatencyMs: input.cdnLatencyMs,
      errorCode: safeLabel(input.errorCode),
      playerState: safeLabel(input.playerState),
      metadata: {
        platform: typeof platform === 'string' ? safeLabel(platform) : undefined,
        surface: typeof surface === 'string' ? safeLabel(surface) : undefined,
      },
      occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(),
    };
  }
}

export const playbackTelemetryService = new PlaybackTelemetryService();
