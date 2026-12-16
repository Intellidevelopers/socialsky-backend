import { VIDEO_SECONDS } from '../../shared/services/media-ingress';

// All coordinates are on the original clip, in integer milliseconds. The end
// is exclusive. Never infer a trim from the duration or the device filename.
export type VideoEdit = { startMs: number; endMs: number; coverMs: number };
export const MAX_INPUT_MS = 600_000;

export function validVideoEdit(edit: unknown): edit is VideoEdit {
  if (!edit || typeof edit !== 'object' || Array.isArray(edit)) return false;
  const { startMs, endMs, coverMs } = edit as VideoEdit;
  return Object.keys(edit).length === 3 && [startMs, endMs, coverMs].every(Number.isSafeInteger)
    && startMs >= 0 && endMs <= MAX_INPUT_MS && endMs > startMs && endMs - startMs <= VIDEO_SECONDS * 1000
    && coverMs >= startMs && coverMs < endMs;
}
