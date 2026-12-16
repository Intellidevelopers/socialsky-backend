import { PlaybackTelemetryInput, PlaybackEventType } from './playback-telemetry.types';

type PlaybackMetricState = {
  accepted: number;
  duplicates: number;
  rejected: number;
  playbackErrors: number;
  totalRebuffers: number;
  watchDurationMs: number;
  skips: number;
  byEventType: Record<PlaybackEventType, number>;
  startupLatencyMs: number[];
  bufferDurationMs: number[];
  cdnLatencyMs: number[];
  bitrate: number[];
  lastEventAt: string | null;
  lastRejectedAt: string | null;
  lastDuplicateAt: string | null;
  lastError: string | null;
};

const MAX_SAMPLES = 1000;
const state: PlaybackMetricState = {
  accepted: 0,
  duplicates: 0,
  rejected: 0,
  playbackErrors: 0,
  totalRebuffers: 0,
  watchDurationMs: 0,
  skips: 0,
  byEventType: {} as Record<PlaybackEventType, number>,
  startupLatencyMs: [],
  bufferDurationMs: [],
  cdnLatencyMs: [],
  bitrate: [],
  lastEventAt: null,
  lastRejectedAt: null,
  lastDuplicateAt: null,
  lastError: null,
};

const percentile = (values: number[], p: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[index].toFixed(2));
};

const pushSample = (samples: number[], value: unknown) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return;
  samples.push(numeric);
  if (samples.length > MAX_SAMPLES) {
    samples.splice(0, samples.length - MAX_SAMPLES);
  }
};

const recordInputSamples = (input: PlaybackTelemetryInput) => {
  if (input.eventType === 'VIDEO_FIRST_FRAME') pushSample(state.startupLatencyMs, input.startupLatencyMs);
  if (input.eventType === 'VIDEO_BUFFERING_ENDED') pushSample(state.bufferDurationMs, input.bufferDurationMs);
  pushSample(state.cdnLatencyMs, input.cdnLatencyMs);
  if (input.eventType === 'VIDEO_RENDITION_SWITCHED') pushSample(state.bitrate, input.bitrate);
  if (input.eventType === 'VIDEO_BUFFERING_STARTED') state.totalRebuffers++;
  if (input.eventType === 'VIDEO_SESSION_ENDED') {
    state.watchDurationMs += input.watchDurationMs ?? 0;
    if (input.outcome === 'skipped') state.skips++;
  }

  state.byEventType[input.eventType] = (state.byEventType[input.eventType] || 0) + 1;
  if (input.eventType === 'VIDEO_PLAYBACK_ERROR') {
    state.playbackErrors += 1;
  }
};

export const recordPlaybackTelemetryAccepted = (input: PlaybackTelemetryInput) => {
  state.accepted += 1;
  state.lastEventAt = new Date().toISOString();
  state.lastError = null;
  recordInputSamples(input);
};

export const recordPlaybackTelemetryDuplicate = (input?: PlaybackTelemetryInput) => {
  state.duplicates += 1;
  state.lastDuplicateAt = new Date().toISOString();
};

export const recordPlaybackTelemetryRejected = (input: PlaybackTelemetryInput | undefined, error: unknown) => {
  state.rejected += 1;
  state.lastRejectedAt = new Date().toISOString();
  state.lastError = 'Playback telemetry rejected';
};

export const getPlaybackTelemetryMetrics = () => ({
  accepted: state.accepted,
  duplicates: state.duplicates,
  rejected: state.rejected,
  playbackErrors: state.playbackErrors,
  totalRebuffers: state.totalRebuffers,
  watchDurationMs: state.watchDurationMs,
  skips: state.skips,
  byEventType: { ...state.byEventType },
  startupLatencyMs: {
    p50: percentile(state.startupLatencyMs, 50),
    p95: percentile(state.startupLatencyMs, 95),
    p99: percentile(state.startupLatencyMs, 99),
  },
  bufferDurationMs: {
    p50: percentile(state.bufferDurationMs, 50),
    p95: percentile(state.bufferDurationMs, 95),
    p99: percentile(state.bufferDurationMs, 99),
  },
  cdnLatencyMs: {
    p50: percentile(state.cdnLatencyMs, 50),
    p95: percentile(state.cdnLatencyMs, 95),
    p99: percentile(state.cdnLatencyMs, 99),
  },
  bitrate: {
    p50: percentile(state.bitrate, 50),
    p95: percentile(state.bitrate, 95),
    p99: percentile(state.bitrate, 99),
  },
  sampleWindow: MAX_SAMPLES,
  lastEventAt: state.lastEventAt,
  lastDuplicateAt: state.lastDuplicateAt,
  lastRejectedAt: state.lastRejectedAt,
  lastError: state.lastError,
});
