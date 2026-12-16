export class PermanentJobError extends Error {}
export class LeaseLostError extends Error {
  constructor() { super('Job lease is no longer current'); }
}

export const calculateRetryDelayMs = (
  attempts: number,
  baseDelayMs: number,
  maxDelayMs: number
): number => {
  const safeAttempts = Math.max(1, attempts);
  const delay = baseDelayMs * Math.pow(2, safeAttempts - 1);
  return Math.min(delay, maxDelayMs);
};

export const shouldRetryJob = (attempts: number, maxAttempts: number): boolean => {
  return attempts < maxAttempts;
};

export const normalizeJobError = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Unknown job failure';
};
