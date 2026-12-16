import type { RequestHandler } from 'express';

// One process runs a fixed control or reserve configuration. Count first pages
// and keep numeric samples only. Each snapshot sorts a bounded copy at scrape.
const windowSize = 512;
function window() {
  const samples: number[] = [];
  let count = 0;
  return {
    add(value: number) { samples[count++ % windowSize] = value; },
    snapshot() {
      const sorted = [...samples].sort((a, b) => a - b);
      const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0;
      return { count, p95: Number(p95.toFixed(2)) };
    },
  };
}

const totals = {
  pages: 0, short: 0, empty: 0, eligible: 0,
  attempted: 0, failed: 0, added: 0, filled: 0, stillShort: 0, stillEmpty: 0,
};
const scoring = window();
const service = window();
const refill = window();
const bytes = { compact: window(), legacy: window(), ranking: window() };

type PageSample = {
  limit: number; initial: number; eligible: boolean; delivered: number; failed: boolean;
  scoringMs: number; serviceMs: number; refillMs?: number;
};

export function recordHomePage({
  limit, initial, eligible, delivered, scoringMs, serviceMs, refillMs, failed,
}: PageSample) {
  totals.pages++;
  if (initial < limit) totals.short++;
  if (initial === 0) totals.empty++;
  if (eligible) totals.eligible++;
  if (refillMs !== undefined) {
    totals.attempted++;
    if (failed) totals.failed++;
    totals.added += delivered - initial;
    if (delivered === limit) totals.filled++;
    refill.add(refillMs);
  }
  if (delivered < limit) totals.stillShort++;
  if (delivered === 0) totals.stillEmpty++;
  scoring.add(scoringMs);
  service.add(serviceMs);
}

// Express has already serialized the complete versioned envelope. Count only
// successful first-page bodies, including legacy preload fields where present.
export function observeHomeBytes(format: 'posts' | 'ranking'): RequestHandler {
  return (req, res, next) => {
    if (req.method === 'GET' && !req.query.cursor && req.query.debug !== 'true') {
      const kind = format === 'posts' ? (req.query.compact === '1' ? 'compact' : 'legacy') : format;
      res.once('finish', () => {
        const length = Number(res.getHeader('content-length'));
        if (res.statusCode === 200 && Number.isSafeInteger(length) && length > 0) bytes[kind].add(length);
      });
    }
    next();
  };
}

export function getHomeMetrics() {
  return {
    windowSize, totals: { ...totals },
    durationMs: { scoring: scoring.snapshot(), service: service.snapshot(), refill: refill.snapshot() },
    bodyBytes: { compact: bytes.compact.snapshot(), legacy: bytes.legacy.snapshot(), ranking: bytes.ranking.snapshot() },
  };
}
