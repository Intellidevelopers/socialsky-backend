import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createCommentSchema, signedUploadSchema, completeSignedUploadSchema } from '../modules/posts/posts.validation';
import { storageService } from '../shared/services/storage.service';
import { requestContextMiddleware } from '../shared/middleware/request-context.middleware';
import { validate } from '../shared/middleware/validate.middleware';
import { errorHandler } from '../shared/middleware/error.middleware';
import { getApiRequestMetrics } from '../shared/metrics/api.metrics';
import logger from '../shared/logger';
import { env } from '../config/env';

test('JSON failures finish once and never echo submitted values', async t => {
  assert.equal(env.NODE_ENV, 'test');
  assert.equal(env.R2.BUCKET, '');
  assert.equal(env.DB_URI, '');
  logger.silent = true;
  const app = express();
  let writes = 0;
  let received!: () => void;
  const partial = new Promise<void>(resolve => { received = resolve; });
  app.use(requestContextMiddleware, (req, res, next) => {
    res.once('finish', () => writes++);
    if (req.path === '/abort') req.once('data', received);
    next();
  });
  app.use(express.json({ limit: '4kb' }));
  app.post('/comment', validate(createCommentSchema));
  app.post('/sign', validate(signedUploadSchema));
  app.post('/complete', validate(completeSignedUploadSchema), async req => {
    await storageService.assertObjectExists(req.body.storageKey);
  });
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const marker = 'private-submission';
  const post = (path: string, body: string) => fetch(base + path, {
    headers: { 'Content-Type': 'application/json' }, method: 'POST', body, signal: AbortSignal.timeout(1000),
  });
  const cases = [
    ['/comment', { text: marker.repeat(20) }, 400, 'VALIDATION_ERROR'],
    ['/sign', { mediaType: marker }, 400, 'VALIDATION_ERROR'],
    ['/complete', { storageKey: 'uploads/missing.mp4', fileName: 'missing.mp4', contentType: 'video/mp4', mediaType: 'video' }, 503, 'STORAGE_UNAVAILABLE'],
  ] as const;
  for (const [path, body, status, code] of cases) {
    await t.test(path, async () => {
      const durations: number[] = [];
      for (let i = 0; i < 100; i++) {
        const start = performance.now();
        const response = await post(path, JSON.stringify(body));
        const raw = await response.text();
        durations.push(performance.now() - start);
        assert.equal(response.status, status);
        assert.doesNotMatch(raw, /private-submission|R2|storageKey|"value"/);
        const { error } = JSON.parse(raw);
        assert.equal(error.code, code);
        if (status === 400) assert.ok(error.details[0].path);
      }
      durations.sort((a, b) => a - b);
      console.log(path, '100/100 p95(ms)', durations[94].toFixed(2), 'max(ms)', durations[99].toFixed(2));
      assert.ok(durations[99] < 1000);
    });
  }
  const broken = await post('/comment', '{' + marker);
  assert.equal(broken.status, 400);
  assert.ok(!(await broken.text()).includes(marker));
  assert.equal((await post('/sign', JSON.stringify({ text: marker.repeat(300) }))).status, 413);
  assert.equal(writes, 302);
  const aborted = http.request(base + '/abort', { method: 'POST', headers: {
    'Content-Length': 200, 'Content-Type': 'application/json',
  } });
  aborted.on('error', () => {});
  aborted.write('{"unfinished":');
  await partial;
  aborted.destroy();
  for (let i = 0; i < 50 && getApiRequestMetrics().requests < 303; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const metrics = getApiRequestMetrics();
  assert.equal(metrics.requests, 303);
  assert.equal(metrics.routes.reduce((total, row) => total + (row.statusCounts['499'] || 0), 0), 1);
  assert.equal(writes, 302);
});
