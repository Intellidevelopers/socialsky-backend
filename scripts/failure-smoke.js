#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const argValue = (name, fallback = '') => {
  const inline = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] || fallback : fallback;
};

const truthy = (value) => ['1', 'true', 'yes', 'on'].includes(String(value || '').toLowerCase());

const baseUrl = (process.env.BASE_URL || argValue('base-url', 'http://localhost:8080')).replace(/\/$/, '');
const apiPrefixInput = process.env.API_PREFIX || argValue('api-prefix', '/api/v1');
const apiPrefix = apiPrefixInput ? `/${apiPrefixInput.replace(/^\/|\/$/g, '')}` : '';
const authToken = process.env.AUTH_TOKEN || '';
const postId = process.env.POST_ID || '';
const outPath = argValue('out');

const expectations = {
  queueOutage: truthy(process.env.EXPECT_QUEUE_OUTAGE || argValue('expect-queue-outage')),
  storageOutage: truthy(process.env.EXPECT_STORAGE_OUTAGE || argValue('expect-storage-outage')),
  transcodeFailure: truthy(process.env.EXPECT_TRANSCODE_FAILURE || argValue('expect-transcode-failure')),
};

const apiPath = (route) => `${apiPrefix}${route}`;

const decodeJwtPayload = (token) => {
  const payload = token.split('.')[1];
  if (!payload) return null;
  const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  try {
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
  } catch {
    return null;
  }
};

const fetchJson = async (route, options = {}) => {
  const headers = {
    Accept: 'application/json',
    ...(options.headers || {}),
  };
  if (options.auth) headers.Authorization = `Bearer ${authToken}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const startedAt = performance.now();
  const response = await fetch(`${baseUrl}${route}`, {
    method: options.method || 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  return {
    status: response.status,
    ok: response.ok,
    latencyMs: Math.round(performance.now() - startedAt),
    json,
    data: json?.data || json,
    text,
  };
};

const result = (name, status, details = {}) => ({
  name,
  status,
  ...details,
});

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

const tests = [];
const addTest = (name, fn, condition = true, skipReason = 'required environment was not provided') => {
  tests.push({ name, fn, condition, skipReason });
};

let metricsSnapshot = null;

addTest('metrics.surface', async () => {
  const response = await fetchJson('/health/metrics');
  assert(response.ok, `expected /health/metrics to return 2xx, got ${response.status}`);
  const metrics = response.data;
  metricsSnapshot = metrics;
  assert(metrics?.api, 'missing api request metrics');
  assert(metrics?.services?.database?.queries, 'missing database query metrics');
  assert(metrics?.queues, 'missing queue metrics');
  assert(metrics?.workers, 'missing worker metrics');
  assert(metrics?.sockets, 'missing socket metrics');
  assert(metrics?.playback, 'missing playback metrics');
  return result('metrics.surface', 'passed', { latencyMs: response.latencyMs });
});

addTest('queue.outage.degraded-metrics', async () => {
  const metrics = metricsSnapshot || (await fetchJson('/health/metrics')).data;
  const queues = Object.values(metrics?.queues || {});
  assert(queues.some((queue) => queue && queue.error), 'Queue outage was expected but no queue metric exposed an error');
  return result('queue.outage.degraded-metrics', 'passed', { queueCount: queues.length });
}, expectations.queueOutage, 'set EXPECT_QUEUE_OUTAGE=true while the MongoDB job worker is intentionally unavailable');

addTest('storage.outage.signed-upload', async () => {
  const response = await fetchJson(apiPath('/posts/uploads/signed-url'), {
    method: 'POST',
    auth: true,
    body: {
      fileName: 'storage-outage-smoke.mp4',
      contentType: 'video/mp4',
      mediaType: 'video',
    },
  });
  assert(response.status === 503, `expected storage outage to return 503, got ${response.status}`);
  return result('storage.outage.signed-upload', 'passed', { statusCode: response.status, latencyMs: response.latencyMs });
}, expectations.storageOutage && Boolean(authToken), 'set AUTH_TOKEN and EXPECT_STORAGE_OUTAGE=true while R2 is intentionally misconfigured');

addTest('upload.partial-complete', async () => {
  const payload = decodeJwtPayload(authToken);
  const userId = payload?.id;
  assert(userId, 'could not decode user id from AUTH_TOKEN');
  const missingKey = `uploads/${userId}/videos/missing-${Date.now()}.mp4`;
  const response = await fetchJson(apiPath('/posts/uploads/complete'), {
    method: 'POST',
    auth: true,
    body: {
      storageKey: missingKey,
      fileName: 'missing.mp4',
      contentType: 'video/mp4',
      mediaType: 'video',
      text: 'partial upload failure smoke',
    },
  });
  assert([404, 503].includes(response.status), `expected missing upload object to return 404 or controlled storage 503, got ${response.status}`);
  return result('upload.partial-complete', 'passed', { statusCode: response.status, latencyMs: response.latencyMs });
}, Boolean(authToken), 'set AUTH_TOKEN to verify partial upload completion failure handling');

addTest('playback.duplicate-event', async () => {
  const eventId = `failure-smoke-${process.pid}-${Date.now()}`;
  const body = {
    postId,
    eventType: 'VIDEO_FIRST_FRAME',
    sessionId: `failure-smoke-${Date.now()}`,
    eventId,
    startupLatencyMs: 123,
    occurredAt: new Date().toISOString(),
  };
  const first = await fetchJson(apiPath('/playback-telemetry/events'), { method: 'POST', auth: true, body });
  assert(first.ok, `first duplicate-event request failed with ${first.status}`);
  const second = await fetchJson(apiPath('/playback-telemetry/events'), { method: 'POST', auth: true, body });
  assert(second.ok, `second duplicate-event request failed with ${second.status}`);
  assert(second.data?.duplicate === true, 'second duplicate-event response did not report duplicate=true');
  return result('playback.duplicate-event', 'passed', { firstStatus: first.status, secondStatus: second.status });
}, Boolean(authToken && postId), 'set AUTH_TOKEN and POST_ID to verify duplicate playback event idempotency');

addTest('transcode.failure.metrics', async () => {
  const metrics = metricsSnapshot || (await fetchJson('/health/metrics')).data;
  const workers = metrics?.workers || {};
  const failedVideoWorker = Object.entries(workers).find(([name, worker]) =>
    String(name).toLowerCase().includes('video') && Number(worker?.failed || 0) > 0
  );
  assert(Boolean(failedVideoWorker), 'expected a video/transcode worker failure metric but none was present');
  return result('transcode.failure.metrics', 'passed', { worker: failedVideoWorker?.[0] });
}, expectations.transcodeFailure, 'set EXPECT_TRANSCODE_FAILURE=true after intentionally running a failing transcode job');

addTest('socket.reconnect', async () => {
  const connectOnce = async () => {
    const openResponse = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling&t=${Date.now()}`);
    const openText = await openResponse.text();
    assert(openResponse.ok, `socket polling open failed with ${openResponse.status}`);
    assert(openText.startsWith('0'), `unexpected Engine.IO open packet: ${openText.slice(0, 80)}`);
    const openPacket = JSON.parse(openText.slice(1));
    const sid = openPacket.sid;
    assert(sid, 'Engine.IO open packet did not include sid');

    const sidParam = encodeURIComponent(sid);
    const connectResponse = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${sidParam}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: `40${JSON.stringify({ token: authToken })}`,
    });
    const connectAck = await connectResponse.text();
    assert(connectResponse.ok, `socket auth connect failed with ${connectResponse.status}: ${connectAck}`);

    const pollResponse = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${sidParam}&t=${Date.now()}`);
    const pollText = await pollResponse.text();
    assert(pollResponse.ok, `socket connect poll failed with ${pollResponse.status}: ${pollText}`);
    assert(pollText.includes('40'), `socket did not emit a connect ack: ${pollText.slice(0, 120)}`);
    assert(!pollText.includes('44'), `socket connect returned an error packet: ${pollText.slice(0, 120)}`);

    await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${sidParam}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: '41',
    }).catch(() => undefined);

    return sid;
  };

  const firstSocketId = await connectOnce();
  const secondSocketId = await connectOnce();
  return result('socket.reconnect', 'passed', { firstSocketId, secondSocketId });
}, Boolean(authToken), 'set AUTH_TOKEN to verify socket reconnect behavior');

const run = async () => {
  const startedAt = new Date().toISOString();
  const results = [];

  for (const test of tests) {
    if (!test.condition) {
      results.push(result(test.name, 'skipped', { reason: test.skipReason }));
      continue;
    }

    try {
      results.push(await test.fn());
    } catch (error) {
      results.push(result(test.name, 'failed', { error: error.message }));
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    startedAt,
    baseUrl,
    apiPrefix,
    expectations,
    results,
    summary: {
      passed: results.filter((entry) => entry.status === 'passed').length,
      failed: results.filter((entry) => entry.status === 'failed').length,
      skipped: results.filter((entry) => entry.status === 'skipped').length,
    },
  };

  const output = JSON.stringify(report, null, 2);
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, `${output}\n`);
  }
  console.log(output);

  if (report.summary.failed > 0) {
    process.exitCode = 2;
  }
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
