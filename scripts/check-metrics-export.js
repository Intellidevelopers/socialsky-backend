#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const smokeRequest = require('./smoke-request');
const argValue = (name, fallback = '') => {
  const inline = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] || fallback : fallback;
};

const baseUrl = (process.env.BASE_URL || argValue('base-url', 'http://localhost:8080')).replace(/\/$/, '');
const outPath = argValue('out');

const requiredSeries = [
  'socialsky_service_up',
  'socialsky_api_requests_total',
  'socialsky_api_failures_total',
  'socialsky_api_latency_ms',
  'socialsky_mongo_queries_total',
  'socialsky_mongo_query_latency_ms',
  'socialsky_cache_operations_total',
  'socialsky_queue_jobs',
  'socialsky_worker_jobs_total',
  'socialsky_socket_connections',
  'socialsky_playback_events_total',
];

const run = async () => {
  const startedAt = performance.now();
  const response = await smokeRequest(`${baseUrl}/metrics`, {
    headers: { Accept: 'text/plain' },
  });
  const body = await response.text();
  const contentType = response.headers.get('content-type') || '';
  // HELP and TYPE declarations alone do not demonstrate an actual sample.
  const samples = body.split(/\r?\n/).filter(line =>
    /^[a-zA-Z_:][\w:]*(?:\{.*\})?\s+-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(line));
  const missingSeries = requiredSeries.filter(name =>
    !samples.some(line => line.startsWith(name + '{') || line.startsWith(name + ' ')));
  if (!samples.some(line => line.startsWith('socialsky_queue_jobs{') && line.includes('state="dead"'))) {
    missingSeries.push('socialsky_queue_jobs{state="dead"}');
  }
  const latencyMs = Math.round(performance.now() - startedAt);

  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl,
    statusCode: response.status,
    ok: response.ok,
    contentType,
    latencyMs,
    requiredSeries,
    missingSeries,
    lineCount: body.split('\n').filter(Boolean).length,
  };

  const output = JSON.stringify(report, null, 2);
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, `${output}\n`);
  }

  console.log(output);

  if (!response.ok || !contentType.includes('text/plain') || missingSeries.length > 0) {
    process.exitCode = 2;
  }
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
