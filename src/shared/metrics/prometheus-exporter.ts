import { OperationsMetricsSnapshot } from './operations.metrics';

type Labels = Record<string, string | number | boolean | null | undefined>;

const escapeLabelValue = (value: string) =>
  value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/"/g, '\\"');

const formatLabels = (labels: Labels = {}) => {
  const entries = Object.entries(labels)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => `${key}="${escapeLabelValue(String(value))}"`);

  return entries.length > 0 ? `{${entries.join(',')}}` : '';
};

const finiteNumber = (value: unknown): number | null => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

const appendGauge = (
  lines: string[],
  name: string,
  value: unknown,
  labels: Labels = {}
) => {
  const numeric = finiteNumber(value);
  if (numeric === null) return;
  lines.push(`${name}${formatLabels(labels)} ${numeric}`);
};

const appendHelp = (lines: string[], name: string, help: string, type = 'gauge') => {
  lines.push(`# HELP ${name} ${help}`);
  lines.push(`# TYPE ${name} ${type}`);
};

export const renderPrometheusMetrics = (snapshot: OperationsMetricsSnapshot) => {
  const lines: string[] = [
    '# SocialSky operational metrics',
    `# Generated at ${snapshot.timestamp}`,
  ];

  appendHelp(lines, 'socialsky_service_up', 'Service dependency status where 1 is connected and 0 is disconnected.');
  appendGauge(lines, 'socialsky_service_up', snapshot.services.database.status === 'connected' ? 1 : 0, { service: 'database' });

  appendGauge(lines, 'socialsky_service_up', snapshot.workerHealth?.healthy ? 1 : 0, { service: 'worker' });
  appendHelp(lines, 'socialsky_api_requests_total', 'Total HTTP requests observed by this process.', 'counter');
  appendGauge(lines, 'socialsky_api_requests_total', snapshot.api.requests);
  appendHelp(lines, 'socialsky_api_failures_total', 'Total HTTP requests with status code 400 or greater observed by this process.', 'counter');
  appendGauge(lines, 'socialsky_api_failures_total', snapshot.api.failures);
  appendHelp(lines, 'socialsky_api_error_rate', 'HTTP failure rate observed by this process.');
  appendGauge(lines, 'socialsky_api_error_rate', snapshot.api.errorRate);
  appendHelp(lines, 'socialsky_api_latency_ms', 'HTTP latency percentiles observed by this process.');
  appendGauge(lines, 'socialsky_api_latency_ms', snapshot.api.p50Ms, { quantile: '0.50' });
  appendGauge(lines, 'socialsky_api_latency_ms', snapshot.api.p95Ms, { quantile: '0.95' });
  appendGauge(lines, 'socialsky_api_latency_ms', snapshot.api.p99Ms, { quantile: '0.99' });

  appendHelp(lines, 'socialsky_api_route_requests_total', 'HTTP requests by normalized route.', 'counter');
  appendHelp(lines, 'socialsky_api_route_failures_total', 'HTTP failures by normalized route.', 'counter');
  appendHelp(lines, 'socialsky_api_route_latency_ms', 'HTTP latency percentiles by normalized route.');
  for (const route of snapshot.api.routes) {
    const labels = { method: route.method, route: route.route };
    appendGauge(lines, 'socialsky_api_route_requests_total', route.requests, labels);
    appendGauge(lines, 'socialsky_api_route_failures_total', route.failures, labels);
    appendGauge(lines, 'socialsky_api_route_latency_ms', route.p50Ms, { ...labels, quantile: '0.50' });
    appendGauge(lines, 'socialsky_api_route_latency_ms', route.p95Ms, { ...labels, quantile: '0.95' });
    appendGauge(lines, 'socialsky_api_route_latency_ms', route.p99Ms, { ...labels, quantile: '0.99' });
  }

  appendHelp(lines, 'socialsky_mongo_queries_total', 'MongoDB queries observed by this process.', 'counter');
  appendGauge(lines, 'socialsky_mongo_queries_total', snapshot.services.database.queries.totalQueries);
  appendHelp(lines, 'socialsky_mongo_query_errors_total', 'MongoDB query errors observed by this process.', 'counter');
  appendGauge(lines, 'socialsky_mongo_query_errors_total', snapshot.services.database.queries.totalErrors);
  appendHelp(lines, 'socialsky_mongo_query_latency_ms', 'MongoDB query p95 latency.');
  appendGauge(lines, 'socialsky_mongo_query_latency_ms', snapshot.services.database.queries.p95Ms, { quantile: '0.95' });
  appendHelp(lines, 'socialsky_mongo_query_operation_total', 'MongoDB queries by collection and operation.', 'counter');
  appendHelp(lines, 'socialsky_mongo_query_operation_errors_total', 'MongoDB query errors by collection and operation.', 'counter');
  appendHelp(lines, 'socialsky_mongo_query_operation_latency_ms', 'MongoDB query latency by collection and operation.');
  for (const query of snapshot.services.database.queries.queries) {
    const labels = { collection: query.collection, operation: query.operation };
    appendGauge(lines, 'socialsky_mongo_query_operation_total', query.count, labels);
    appendGauge(lines, 'socialsky_mongo_query_operation_errors_total', query.errors, labels);
    appendGauge(lines, 'socialsky_mongo_query_operation_latency_ms', query.p95Ms, { ...labels, quantile: '0.95' });
    appendGauge(lines, 'socialsky_mongo_query_operation_latency_ms', query.maxMs, { ...labels, quantile: 'max' });
  }

  appendHelp(lines, 'socialsky_cache_operations_total', 'Cache operation counters.', 'counter');
  for (const [key, value] of Object.entries(snapshot.cache)) {
    if (key === 'hitRatio') continue;
    appendGauge(lines, 'socialsky_cache_operations_total', value, { operation: key });
  }
  appendHelp(lines, 'socialsky_cache_hit_ratio', 'Cache hit ratio observed by this process.');
  appendGauge(lines, 'socialsky_cache_hit_ratio', snapshot.cache.hitRatio);

  appendHelp(lines, 'socialsky_queue_jobs', 'MongoDB job queue counts.');
  appendHelp(lines, 'socialsky_queue_age_ms', 'MongoDB job queue oldest waiting and active job ages.');
  appendHelp(lines, 'socialsky_queue_metrics_error', 'Queue metrics availability where 1 means metrics failed for that queue.');
  for (const [queue, rawMetric] of Object.entries(snapshot.queues)) {
    const metric = rawMetric as any;
    if (metric?.error) {
      appendGauge(lines, 'socialsky_queue_metrics_error', 1, { queue });
      continue;
    }

    appendGauge(lines, 'socialsky_queue_metrics_error', 0, { queue });
    for (const key of ['waiting', 'active', 'completed', 'failed', 'dead', 'delayed', 'paused', 'repeatable']) {
      appendGauge(lines, 'socialsky_queue_jobs', metric?.[key], { queue, state: key });
    }
    appendGauge(lines, 'socialsky_queue_age_ms', metric?.oldestWaitingAgeMs, { queue, state: 'oldest_waiting' });
    appendGauge(lines, 'socialsky_queue_age_ms', metric?.oldestActiveAgeMs, { queue, state: 'oldest_active' });
  }

  appendHelp(lines, 'socialsky_worker_jobs_total', 'Job counts across fresh worker heartbeats. Counts can decrease on restart or expiry.');
  appendHelp(lines, 'socialsky_worker_duration_ms', 'Worker job duration summaries.');
  for (const [worker, rawMetric] of Object.entries(snapshot.workers)) {
    const metric = rawMetric as any;
    for (const key of ['active', 'completed', 'failed', 'retried']) {
      appendGauge(lines, 'socialsky_worker_jobs_total', metric?.[key], { worker, state: key });
    }
    appendGauge(lines, 'socialsky_worker_duration_ms', metric?.durationMs?.average, { worker, statistic: 'average' });
    appendGauge(lines, 'socialsky_worker_duration_ms', metric?.durationMs?.max, { worker, statistic: 'max' });
    appendGauge(lines, 'socialsky_worker_duration_ms', metric?.durationMs?.last, { worker, statistic: 'last' });
  }

  appendHelp(lines, 'socialsky_socket_connections', 'Socket.IO connection counters.');
  appendGauge(lines, 'socialsky_socket_connections', snapshot.sockets.activeConnections, { state: 'active' });
  appendGauge(lines, 'socialsky_socket_connections', snapshot.sockets.totalConnections, { state: 'total' });
  appendGauge(lines, 'socialsky_socket_connections', snapshot.sockets.disconnects, { state: 'disconnects' });
  appendGauge(lines, 'socialsky_socket_connections', snapshot.sockets.authFailures, { state: 'auth_failures' });
  appendHelp(lines, 'socialsky_socket_adapter_info', 'Socket.IO adapter mode where the active mode has value 1.');
  appendGauge(lines, 'socialsky_socket_adapter_info', 1, { adapter: snapshot.sockets.adapterMode });
  appendHelp(lines, 'socialsky_socket_events_total', 'Socket.IO events observed by this process.', 'counter');
  for (const [event, count] of Object.entries(snapshot.sockets.events)) {
    appendGauge(lines, 'socialsky_socket_events_total', count, { event });
  }

  appendHelp(lines, 'socialsky_home_total', 'For You first pages and reserve outcomes.', 'counter');
  for (const [event, count] of Object.entries(snapshot.home.totals)) {
    appendGauge(lines, 'socialsky_home_total', count, { event });
  }
  for (const [unit, samples] of [
    ['duration_ms', snapshot.home.durationMs], ['body_bytes', snapshot.home.bodyBytes],
  ] as const) {
    const name = 'socialsky_home_' + unit;
    appendHelp(lines, name, 'For You first page p95 over the most recent local samples.');
    appendHelp(lines, name + '_samples_total', 'For You samples since startup.', 'counter');
    for (const [kind, sample] of Object.entries(samples)) {
      appendGauge(lines, name + '_samples_total', sample.count, { kind });
      if (sample.count) appendGauge(lines, name, sample.p95, { kind, quantile: '0.95' });
    }
  }

  appendHelp(lines, 'socialsky_playback_events_total', 'Playback telemetry lifecycle counters.', 'counter');
  appendGauge(lines, 'socialsky_playback_events_total', snapshot.playback.accepted, { state: 'accepted' });
  appendGauge(lines, 'socialsky_playback_events_total', snapshot.playback.duplicates, { state: 'duplicates' });
  appendGauge(lines, 'socialsky_playback_events_total', snapshot.playback.rejected, { state: 'rejected' });
  appendGauge(lines, 'socialsky_playback_events_total', snapshot.playback.playbackErrors, { state: 'playback_errors' });
  appendGauge(lines, 'socialsky_playback_events_total', snapshot.playback.totalRebuffers, { state: 'rebuffer_count' });
  appendHelp(lines, 'socialsky_playback_event_type_total', 'Playback telemetry events by type.', 'counter');
  for (const [eventType, count] of Object.entries(snapshot.playback.byEventType)) {
    appendGauge(lines, 'socialsky_playback_event_type_total', count, { event_type: eventType });
  }
  appendHelp(lines, 'socialsky_playback_quality_ms', 'Playback quality latency percentiles.');
  for (const [name, samples] of Object.entries({
    startup_latency: snapshot.playback.startupLatencyMs,
    buffer_duration: snapshot.playback.bufferDurationMs,
    cdn_latency: snapshot.playback.cdnLatencyMs,
  })) {
    appendGauge(lines, 'socialsky_playback_quality_ms', samples.p50, { metric: name, quantile: '0.50' });
    appendGauge(lines, 'socialsky_playback_quality_ms', samples.p95, { metric: name, quantile: '0.95' });
    appendGauge(lines, 'socialsky_playback_quality_ms', samples.p99, { metric: name, quantile: '0.99' });
  }
  appendHelp(lines, 'socialsky_playback_bitrate', 'Playback bitrate percentiles.');
  appendGauge(lines, 'socialsky_playback_bitrate', snapshot.playback.bitrate.p50, { quantile: '0.50' });
  appendGauge(lines, 'socialsky_playback_bitrate', snapshot.playback.bitrate.p95, { quantile: '0.95' });
  appendGauge(lines, 'socialsky_playback_bitrate', snapshot.playback.bitrate.p99, { quantile: '0.99' });

  return `${lines.join('\n')}\n`;
};
