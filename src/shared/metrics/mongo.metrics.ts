import mongoose from 'mongoose';

type MongoQueryMetric = {
  collection: string;
  operation: string;
  count: number;
  errors: number;
  totalMs: number;
  maxMs: number;
  durationsMs: number[];
  lastMs: number;
  lastAt: string | null;
  lastError: string | null;
};

const MAX_SAMPLES_PER_QUERY = 1000;
const metrics = new Map<string, MongoQueryMetric>();
let installed = false;

const percentile = (values: number[], p: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[index].toFixed(2));
};

const pushSample = (samples: number[], value: number) => {
  samples.push(value);
  if (samples.length > MAX_SAMPLES_PER_QUERY) {
    samples.splice(0, samples.length - MAX_SAMPLES_PER_QUERY);
  }
};

const recordMongoQuery = (
  collection: string,
  operation: string,
  durationMs: number,
  error: unknown = null
) => {
  const key = `${collection}.${operation}`;
  const existing = metrics.get(key) || {
    collection,
    operation,
    count: 0,
    errors: 0,
    totalMs: 0,
    maxMs: 0,
    durationsMs: [],
    lastMs: 0,
    lastAt: null,
    lastError: null,
  };

  existing.count += 1;
  existing.totalMs += durationMs;
  existing.maxMs = Math.max(existing.maxMs, durationMs);
  existing.lastMs = durationMs;
  existing.lastAt = new Date().toISOString();
  existing.lastError = error instanceof Error ? error.message : error ? String(error) : null;
  if (error) existing.errors += 1;
  pushSample(existing.durationsMs, durationMs);

  metrics.set(key, existing);
};

export const installMongoQueryMetrics = () => {
  if (installed) return;
  installed = true;

  const originalQueryExec = mongoose.Query.prototype.exec;
  const originalAggregateExec = mongoose.Aggregate.prototype.exec;

  (mongoose.Query.prototype as any).exec = async function patchedExec(...args: unknown[]) {
    const query = this as any;
    const collection =
      query?.mongooseCollection?.name ||
      query?.model?.collection?.name ||
      query?.model?.modelName ||
      'unknown';
    const operation = query?.op || 'unknown';
    const startedAt = process.hrtime.bigint();

    try {
      const result = await originalQueryExec.apply(this, args as any);
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      recordMongoQuery(collection, operation, durationMs);
      return result;
    } catch (error) {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      recordMongoQuery(collection, operation, durationMs, error);
      throw error;
    }
  };

  (mongoose.Aggregate.prototype as any).exec = async function patchedAggregateExec(...args: unknown[]) {
    const aggregate = this as any;
    const collection =
      aggregate?._model?.collection?.name ||
      aggregate?._model?.modelName ||
      'unknown';
    const operation = 'aggregate';
    const startedAt = process.hrtime.bigint();

    try {
      const result = await originalAggregateExec.apply(this, args as any);
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      recordMongoQuery(collection, operation, durationMs);
      return result;
    } catch (error) {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      recordMongoQuery(collection, operation, durationMs, error);
      throw error;
    }
  };
};

export const getMongoQueryMetrics = () => {
  const queries = [...metrics.values()].map((metric) => ({
    collection: metric.collection,
    operation: metric.operation,
    count: metric.count,
    errors: metric.errors,
    errorRate: metric.count > 0 ? Number((metric.errors / metric.count).toFixed(4)) : 0,
    avgMs: metric.count > 0 ? Number((metric.totalMs / metric.count).toFixed(2)) : 0,
    p95Ms: percentile(metric.durationsMs, 95),
    maxMs: Number(metric.maxMs.toFixed(2)),
    lastMs: Number(metric.lastMs.toFixed(2)),
    lastAt: metric.lastAt,
    lastError: metric.lastError,
  }));

  const totalQueries = queries.reduce((sum, query) => sum + query.count, 0);
  const totalErrors = queries.reduce((sum, query) => sum + query.errors, 0);
  const allDurations = [...metrics.values()].flatMap((metric) => metric.durationsMs);

  return {
    installed,
    totalQueries,
    totalErrors,
    errorRate: totalQueries > 0 ? Number((totalErrors / totalQueries).toFixed(4)) : 0,
    p95Ms: percentile(allDurations, 95),
    sampleWindowPerQuery: MAX_SAMPLES_PER_QUERY,
    queries: queries.sort((a, b) => b.count - a.count),
  };
};
