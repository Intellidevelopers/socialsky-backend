type WorkerMetric = {
  active: number;
  completed: number;
  failed: number;
  retried: number;
  durationMsTotal: number;
  durationMsMax: number;
  lastDurationMs: number | null;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastFailedAt: string | null;
};

type WorkerMetricJob = {
  processedOn?: number;
  finishedOn?: number;
  attemptsMade?: number;
};

const metrics = new Map<string, WorkerMetric>();

const ensureMetric = (label: string): WorkerMetric => {
  const existing = metrics.get(label);
  if (existing) return existing;

  const created: WorkerMetric = {
    active: 0,
    completed: 0,
    failed: 0,
    retried: 0,
    durationMsTotal: 0,
    durationMsMax: 0,
    lastDurationMs: null,
    lastStartedAt: null,
    lastCompletedAt: null,
    lastFailedAt: null,
  };
  metrics.set(label, created);
  return created;
};

const jobDurationMs = (job?: WorkerMetricJob): number | null => {
  const started = Number(job?.processedOn || 0);
  const finished = Number(job?.finishedOn || Date.now());
  if (!started || finished < started) return null;
  return finished - started;
};

export const recordWorkerActive = (label: string, job?: WorkerMetricJob) => {
  const metric = ensureMetric(label);
  metric.active += 1;
  // Count each retry exactly once, including one that loses its lease.
  if ((job?.attemptsMade ?? 0) > 1) metric.retried++;
  metric.lastStartedAt = new Date(job?.processedOn || Date.now()).toISOString();
};

export const recordWorkerCompleted = (label: string, job?: WorkerMetricJob) => {
  const metric = ensureMetric(label);
  metric.active = Math.max(0, metric.active - 1);
  metric.completed += 1;
  metric.lastCompletedAt = new Date(job?.finishedOn || Date.now()).toISOString();

  const durationMs = jobDurationMs(job);
  if (durationMs !== null) {
    metric.lastDurationMs = durationMs;
    metric.durationMsTotal += durationMs;
    metric.durationMsMax = Math.max(metric.durationMsMax, durationMs);
  }

};

export const recordWorkerFailed = (label: string, job: WorkerMetricJob | undefined, _error: unknown) => {
  const metric = ensureMetric(label);
  metric.active = Math.max(0, metric.active - 1);
  metric.failed += 1;
  metric.lastFailedAt = new Date(job?.finishedOn || Date.now()).toISOString();

  const durationMs = jobDurationMs(job);
  if (durationMs !== null) {
    metric.lastDurationMs = durationMs;
    metric.durationMsTotal += durationMs;
    metric.durationMsMax = Math.max(metric.durationMsMax, durationMs);
  }
};

export const registerWorker = (label: string) => { ensureMetric(label); };
export type WorkerSample = WorkerMetric & { label: string };
export const workerSamples = (): WorkerSample[] =>
  [...metrics].map(([label, metric]) => ({ label, ...metric }));

// Pool raw counts and duration sums rather than averaging worker averages.
// The latest sample for each process replaces its previous heartbeat.
export function combineWorkerSamples(samples: WorkerSample[]) {
  const totals = new Map<string, WorkerMetric>();
  for (const sample of samples) {
    const total = totals.get(sample.label);
    if (!total) {
      totals.set(sample.label, { ...sample });
      continue;
    }
    const latest = (m: WorkerMetric) => Math.max(
      Date.parse(m.lastFailedAt ?? '') || 0, Date.parse(m.lastCompletedAt ?? '') || 0,
    );
    if (latest(sample) > latest(total)) total.lastDurationMs = sample.lastDurationMs;
    for (const key of ['lastStartedAt', 'lastCompletedAt', 'lastFailedAt'] as const) {
      if ((sample[key] ?? '') > (total[key] ?? '')) total[key] = sample[key];
    }
    for (const key of ['active', 'completed', 'failed', 'retried', 'durationMsTotal'] as const) {
      total[key] += sample[key];
    }
    total.durationMsMax = Math.max(total.durationMsMax, sample.durationMsMax);
  }
  return Object.fromEntries([...totals].map(([label, metric]) => {
    const averageDurationMs = metric.completed + metric.failed > 0
      ? Number((metric.durationMsTotal / (metric.completed + metric.failed)).toFixed(2))
      : null;

    return [
      label,
      {
        active: metric.active,
        completed: metric.completed,
        failed: metric.failed,
        retried: metric.retried,
        durationMs: {
          average: averageDurationMs,
          max: metric.durationMsMax,
          last: metric.lastDurationMs,
        },
        lastStartedAt: metric.lastStartedAt,
        lastCompletedAt: metric.lastCompletedAt,
        lastFailedAt: metric.lastFailedAt,
        lastFailure: null,
      },
    ] as const;
  }));
}

export const getWorkerMetrics = () => combineWorkerSamples(workerSamples());
