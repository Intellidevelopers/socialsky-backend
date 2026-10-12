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
  lastFailure: string | null;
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
    lastFailure: null,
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

  const attemptsMade = Number(job?.attemptsMade || 0);
  if (attemptsMade > 1) {
    metric.retried += attemptsMade - 1;
  }
};

export const recordWorkerFailed = (label: string, job: WorkerMetricJob | undefined, error: unknown) => {
  const metric = ensureMetric(label);
  metric.active = Math.max(0, metric.active - 1);
  metric.failed += 1;
  metric.lastFailedAt = new Date(Date.now()).toISOString();
  metric.lastFailure = error instanceof Error ? error.message : String(error || 'Unknown worker failure');

  const attemptsMade = Number(job?.attemptsMade || 0);
  if (attemptsMade > 1) {
    metric.retried += attemptsMade - 1;
  }

  const durationMs = jobDurationMs(job);
  if (durationMs !== null) {
    metric.lastDurationMs = durationMs;
    metric.durationMsTotal += durationMs;
    metric.durationMsMax = Math.max(metric.durationMsMax, durationMs);
  }
};

export const getWorkerMetrics = () => Object.fromEntries(
  [...metrics.entries()].map(([label, metric]) => {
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
        lastFailure: metric.lastFailure,
      },
    ];
  })
);
