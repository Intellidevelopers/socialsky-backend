type ApiRouteMetric = {
  method: string;
  route: string;
  requests: number;
  failures: number;
  clientErrors: number;
  serverErrors: number;
  statusCounts: Record<string, number>;
  durationsMs: number[];
  lastStatusCode: number | null;
  lastSeenAt: string | null;
};

export type ApiRequestMetricInput = {
  method: string;
  route: string;
  statusCode: number;
  durationMs: number;
};

const MAX_SAMPLES_PER_ROUTE = 1000;
const metrics = new Map<string, ApiRouteMetric>();

const percentile = (values: number[], p: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[index].toFixed(2));
};

const pushSample = (samples: number[], value: number) => {
  samples.push(value);
  if (samples.length > MAX_SAMPLES_PER_ROUTE) {
    samples.splice(0, samples.length - MAX_SAMPLES_PER_ROUTE);
  }
};

export const normalizeApiRoute = (method: string, originalUrl: string) => {
  const pathOnly = (originalUrl || '/').split('?')[0] || '/';
  const normalizedPath = pathOnly
    .replace(/\/[0-9a-fA-F]{24}(?=\/|$)/g, '/:id')
    .replace(/\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?=\/|$)/g, '/:uuid')
    .replace(/\/\d+(?=\/|$)/g, '/:number');

  return `${method.toUpperCase()} ${normalizedPath}`;
};

export const recordApiRequest = ({
  method,
  route,
  statusCode,
  durationMs,
}: ApiRequestMetricInput) => {
  const normalizedRoute = normalizeApiRoute(method, route);
  const key = normalizedRoute;
  const existing = metrics.get(key) || {
    method: method.toUpperCase(),
    route: normalizedRoute.replace(`${method.toUpperCase()} `, ''),
    requests: 0,
    failures: 0,
    clientErrors: 0,
    serverErrors: 0,
    statusCounts: {},
    durationsMs: [],
    lastStatusCode: null,
    lastSeenAt: null,
  };

  existing.requests += 1;
  if (statusCode >= 400) existing.failures += 1;
  if (statusCode >= 400 && statusCode < 500) existing.clientErrors += 1;
  if (statusCode >= 500) existing.serverErrors += 1;
  existing.statusCounts[String(statusCode)] = (existing.statusCounts[String(statusCode)] || 0) + 1;
  existing.lastStatusCode = statusCode;
  existing.lastSeenAt = new Date().toISOString();
  pushSample(existing.durationsMs, durationMs);

  metrics.set(key, existing);
};

const snapshotRoute = (metric: ApiRouteMetric) => ({
  method: metric.method,
  route: metric.route,
  requests: metric.requests,
  failures: metric.failures,
  clientErrors: metric.clientErrors,
  serverErrors: metric.serverErrors,
  errorRate: metric.requests > 0 ? Number((metric.failures / metric.requests).toFixed(4)) : 0,
  p50Ms: percentile(metric.durationsMs, 50),
  p95Ms: percentile(metric.durationsMs, 95),
  p99Ms: percentile(metric.durationsMs, 99),
  statusCounts: { ...metric.statusCounts },
  lastStatusCode: metric.lastStatusCode,
  lastSeenAt: metric.lastSeenAt,
});

export const getApiRequestMetrics = () => {
  const routes = [...metrics.values()].map(snapshotRoute);
  const allDurations = [...metrics.values()].flatMap((metric) => metric.durationsMs);
  const totalRequests = routes.reduce((sum, route) => sum + route.requests, 0);
  const totalFailures = routes.reduce((sum, route) => sum + route.failures, 0);
  const totalClientErrors = routes.reduce((sum, route) => sum + route.clientErrors, 0);
  const totalServerErrors = routes.reduce((sum, route) => sum + route.serverErrors, 0);

  return {
    requests: totalRequests,
    failures: totalFailures,
    clientErrors: totalClientErrors,
    serverErrors: totalServerErrors,
    errorRate: totalRequests > 0 ? Number((totalFailures / totalRequests).toFixed(4)) : 0,
    p50Ms: percentile(allDurations, 50),
    p95Ms: percentile(allDurations, 95),
    p99Ms: percentile(allDurations, 99),
    sampleWindowPerRoute: MAX_SAMPLES_PER_ROUTE,
    routes: routes.sort((a, b) => b.requests - a.requests),
  };
};
