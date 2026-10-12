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
const durationSeconds = Number(process.env.DURATION_SECONDS || argValue('duration', '30'));
const concurrency = Number(process.env.CONCURRENCY || argValue('concurrency', '10'));
const authToken = process.env.AUTH_TOKEN || '';
const postId = process.env.POST_ID || '';
const chatId = process.env.CHAT_ID || '';
const liveStreamId = process.env.LIVE_STREAM_ID || '';
const searchQuery = process.env.SEARCH_QUERY || 'music';
const uploadFileName = process.env.UPLOAD_FILE_NAME || 'load-smoke.mp4';
const enableWriteScenarios = truthy(process.env.ENABLE_WRITE_SCENARIOS || argValue('enable-write-scenarios'));
const enableUploadScenarios = truthy(process.env.ENABLE_UPLOAD_SCENARIOS || argValue('enable-upload-scenarios'));
const outPath = argValue('out');

const apiPath = (route) => `${apiPrefix}${route}`;

const scenarios = [
  { name: 'health', method: 'GET', path: '/health', weight: 4, group: 'readiness' },
  { name: 'metrics', method: 'GET', path: '/health/metrics', weight: 1, group: 'operations' },
];

const addScenario = (scenario, condition = true) => {
  if (condition) scenarios.push(scenario);
};

if (authToken) {
  addScenario({ name: 'feed.forYou', method: 'GET', path: apiPath('/ranking/for-you?limit=12'), weight: 4, auth: true, group: 'feed' });
  addScenario({ name: 'feed.following', method: 'GET', path: apiPath('/ranking/following?limit=12'), weight: 3, auth: true, group: 'feed' });
  addScenario({ name: 'feed.reelsAlias', method: 'GET', path: apiPath('/posts?limit=12&reelsOnly=true'), weight: 2, auth: true, group: 'feed' });

  addScenario({ name: 'live.active', method: 'GET', path: apiPath('/live?limit=20'), weight: 2, auth: true, group: 'live' });
  addScenario({ name: 'chat.list', method: 'GET', path: apiPath('/chat?limit=20'), weight: 2, auth: true, group: 'chat' });
  addScenario({ name: 'notifications.list', method: 'GET', path: apiPath('/notifications?limit=20'), weight: 2, auth: true, group: 'notifications' });
  addScenario({ name: 'notifications.unreadCount', method: 'GET', path: apiPath('/notifications/unread-count'), weight: 1, auth: true, group: 'notifications' });
  addScenario({ name: 'search.results', method: 'GET', path: apiPath(`/search?q=${encodeURIComponent(searchQuery)}&limit=12`), weight: 3, auth: true, group: 'search' });
  addScenario({ name: 'search.autocomplete', method: 'GET', path: apiPath(`/search/autocomplete?q=${encodeURIComponent(searchQuery)}&limit=12`), weight: 2, auth: true, group: 'search' });
  addScenario({ name: 'search.trending', method: 'GET', path: apiPath('/search/trending'), weight: 1, auth: true, group: 'search' });

  addScenario({ name: 'chat.messages', method: 'GET', path: apiPath(`/chat/${chatId}/messages?limit=20`), weight: 2, auth: true, group: 'chat' }, Boolean(chatId));

  if (enableWriteScenarios && postId) {
    addScenario({
      name: 'interaction.view',
      method: 'POST',
      path: apiPath(`/posts/${postId}/view`),
      weight: 3,
      auth: true,
      group: 'interactions',
      body: () => ({
        visibleMs: Math.floor(2000 + Math.random() * 5000),
        watchDurationMs: Math.floor(2000 + Math.random() * 10000),
        source: 'load-smoke',
        sessionId: `load-${process.pid}-${Date.now()}`,
      }),
    });
    addScenario({ name: 'interaction.like', method: 'POST', path: apiPath(`/posts/${postId}/like`), weight: 1, auth: true, group: 'interactions' });
    addScenario({ name: 'interaction.bookmark', method: 'POST', path: apiPath(`/posts/${postId}/bookmark`), weight: 1, auth: true, group: 'interactions' });
    addScenario({
      name: 'interaction.shareIntent',
      method: 'POST',
      path: apiPath('/share/intent'),
      weight: 1,
      auth: true,
      group: 'interactions',
      body: () => ({ type: 'post', targetId: postId, channel: 'copy_link' }),
    });
    addScenario({
      name: 'interaction.shareCompleted',
      method: 'POST',
      path: apiPath('/share/completed'),
      weight: 1,
      auth: true,
      group: 'interactions',
      body: () => ({ type: 'post', targetId: postId, channel: 'copy_link' }),
    });
    addScenario({
      name: 'playbackTelemetry.event',
      method: 'POST',
      path: apiPath('/playback-telemetry/events'),
      weight: 2,
      auth: true,
      group: 'playback',
      body: () => ({
        postId,
        eventType: 'VIDEO_FIRST_FRAME',
        sessionId: `load-${Date.now()}`,
        eventId: `load-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        startupLatencyMs: Math.floor(50 + Math.random() * 500),
        occurredAt: new Date().toISOString(),
      }),
    });
  }

  if (enableWriteScenarios && liveStreamId) {
    addScenario({ name: 'live.join', method: 'POST', path: apiPath(`/live/${liveStreamId}/join`), weight: 2, auth: true, group: 'live' });
    addScenario({ name: 'live.leave', method: 'POST', path: apiPath(`/live/${liveStreamId}/leave`), weight: 2, auth: true, group: 'live' });
    addScenario({ name: 'live.comments', method: 'GET', path: apiPath(`/live/${liveStreamId}/comments?limit=20`), weight: 1, auth: true, group: 'live' });
  }

  if (enableUploadScenarios) {
    addScenario({
      name: 'upload.signedUrl',
      method: 'POST',
      path: apiPath('/posts/uploads/signed-url'),
      weight: 1,
      auth: true,
      group: 'upload',
      body: () => ({
        fileName: uploadFileName,
        contentType: 'video/mp4',
        mediaType: 'video',
      }),
    });
  }
}

const weightedScenarios = scenarios.flatMap((scenario) =>
  Array.from({ length: scenario.weight }, () => scenario)
);

const measurements = [];

const percentile = (values, p) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
};

const requestScenario = async (scenario) => {
  const startedAt = performance.now();
  let status = 0;
  let ok = false;
  let error = '';

  try {
    const headers = { Accept: 'application/json' };
    const init = { method: scenario.method, headers };
    if (scenario.auth) headers.Authorization = `Bearer ${authToken}`;
    if (scenario.body) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(scenario.body());
    }

    const response = await fetch(`${baseUrl}${scenario.path}`, init);
    status = response.status;
    ok = response.ok;
    await response.arrayBuffer();
  } catch (err) {
    error = err.message;
  }

  measurements.push({
    scenario: scenario.name,
    group: scenario.group,
    status,
    ok,
    error,
    latencyMs: Math.round(performance.now() - startedAt),
  });
};

const worker = async (deadline) => {
  while (Date.now() < deadline) {
    const scenario = weightedScenarios[Math.floor(Math.random() * weightedScenarios.length)];
    await requestScenario(scenario);
  }
};

const summarizeEntries = (entries) => {
  const latencies = entries.map((entry) => entry.latencyMs);
  const statusCounts = entries.reduce((acc, entry) => {
    acc[entry.status || 'network_error'] = (acc[entry.status || 'network_error'] || 0) + 1;
    return acc;
  }, {});
  const failures = entries.filter((entry) => !entry.ok).length;

  return {
    requests: entries.length,
    failures,
    errorRate: entries.length ? Number((failures / entries.length).toFixed(4)) : 0,
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
    statusCounts,
  };
};

const summarize = () => {
  const byScenario = {};
  const byGroup = {};
  for (const measurement of measurements) {
    byScenario[measurement.scenario] ||= [];
    byScenario[measurement.scenario].push(measurement);
    byGroup[measurement.group || 'unknown'] ||= [];
    byGroup[measurement.group || 'unknown'].push(measurement);
  }

  return {
    generatedAt: new Date().toISOString(),
    baseUrl,
    apiPrefix,
    durationSeconds,
    concurrency,
    authenticatedScenariosEnabled: Boolean(authToken),
    writeScenariosEnabled: enableWriteScenarios,
    uploadScenariosEnabled: enableUploadScenarios,
    configuredIds: {
      postId: Boolean(postId),
      chatId: Boolean(chatId),
      liveStreamId: Boolean(liveStreamId),
    },
    enabledScenarioNames: scenarios.map((scenario) => scenario.name),
    totalRequests: measurements.length,
    groups: Object.fromEntries(Object.entries(byGroup).map(([name, entries]) => [name, summarizeEntries(entries)])),
    scenarios: Object.fromEntries(Object.entries(byScenario).map(([name, entries]) => [name, summarizeEntries(entries)])),
  };
};

const run = async () => {
  if (weightedScenarios.length === 0) {
    throw new Error('No load scenarios are enabled');
  }

  const deadline = Date.now() + durationSeconds * 1000;
  await Promise.all(Array.from({ length: concurrency }, () => worker(deadline)));
  const report = summarize();
  const output = JSON.stringify(report, null, 2);
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, `${output}\n`);
  }
  console.log(output);

  const totalFailures = measurements.filter((entry) => !entry.ok).length;
  if (measurements.length === 0 || totalFailures / measurements.length > 0.01) {
    process.exitCode = 2;
  }
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
