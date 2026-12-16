import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, fork } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import jwt from 'jsonwebtoken';
import app from '../app';
import { env } from '../config/env';
import { User } from '../modules/auth/auth.schema';
import { TokenBlacklistService } from '../shared/services/token-blacklist.service';
import { getOperationsMetricsSnapshot } from '../shared/metrics/operations.metrics';
import { renderPrometheusMetrics } from '../shared/metrics/prometheus-exporter';
import { JOB_TYPES, JOB_QUEUES } from '../jobs/constants/job-types';
import { JobModel } from '../jobs/models/job.model';
import { jobService } from '../jobs/services/job.service';

const uri = process.env.KRUVIQ_TEST_MONGO_URI;
test('operations on a disposable replica', {
  skip: !uri && !process.env.CI && 'Set KRUVIQ_TEST_MONGO_URI to a disposable loopback replica',
}, async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri));
  const dbName = 'test_ops_' + new Types.ObjectId();
  await mongoose.connect(uri, { dbName, monitorCommands: true, autoCreate: false, autoIndex: false });
  const previousToken = process.env.METRICS_TOKEN;
  process.env.METRICS_TOKEN = randomUUID();
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    if (previousToken) process.env.METRICS_TOKEN = previousToken;
    else delete process.env.METRICS_TOKEN;
    server.closeAllConnections();
    server.close();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;

  await t.test('20 simultaneous scrapes read one queue and heartbeat snapshot from separate workers', async t => {
    await Promise.all(['primary', 'secondary'].map(async identity => {
      const child = fork(require.resolve('./worker-sample'), [identity], {
        env: { ...process.env, TEST_DB_NAME: dbName },
        execArgv: __filename.endsWith('.ts') ? ['-r', 'ts-node/register/transpile-only'] : [],
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      });
      try {
        const [code] = await once(child, 'exit', { signal: AbortSignal.timeout(30000) });
        assert.equal(code, 0);
      } finally { if (child.exitCode === null) child.kill(); }
    }));
    const job = await jobService.enqueue(JOB_TYPES.TRANSCODE_HLS, {
      postId: 'post', userId: 'user', sourceKey: 'local', sourceUrl: 'local',
      originalName: 'input', contentType: 'video/mp4', isReel: true,
    });
    await JobModel.updateOne({ _id: job._id }, { $set: { status: 'dead', lastError: 'private-provider-message' } });
    let calls = 0;
    mongoose.connection.getClient().on('commandStarted', event => {
      if (event.databaseName === dbName && ['find', 'aggregate', 'getMore', 'count'].includes(event.commandName)) calls++;
    });
    const snapshots = await Promise.all(Array.from({ length: 20 }, () => getOperationsMetricsSnapshot()));
    const concurrentCalls = calls;
    const single = await getOperationsMetricsSnapshot();
    const singleCalls = calls - concurrentCalls;
    const text = renderPrometheusMetrics(single);
    const samples = text.split('\n').filter(line => line.startsWith('socialsky_worker_jobs_total{')).length;
    t.diagnostic(JSON.stringify({ concurrentCalls, singleCalls, samples, dead: single.queues[JOB_QUEUES.VIDEO_PROCESSING].dead }));
    assert.ok(singleCalls > 0 && singleCalls <= 5);
    assert.equal(concurrentCalls, singleCalls);
    assert.equal(new Set(snapshots).size, 1);
    assert.equal(samples, 4);
    assert.match(text, /socialsky_queue_jobs\{queue="video-processing",state="dead"\} 1\n/);
    assert.ok(!JSON.stringify(single).includes('private-provider-message'));
    const media = single.workers['worker-media'];
    assert.deepEqual([media.completed, media.failed, media.retried, media.active], [2, 2, 2, 1]);
    assert.equal(media.durationMs.average, 40);
    assert.equal(media.durationMs.max, 100);
    const api = await fetch(base + '/metrics', {
      headers: { Authorization: 'Bearer ' + process.env.METRICS_TOKEN }, signal: AbortSignal.timeout(5000),
    });
    assert.equal(api.status, 200);
    assert.match(await api.text(), /socialsky_worker_jobs_total\{worker="worker-media",state="completed"\} 2\n/);
    const check = () => promisify(execFile)(process.execPath, ['scripts/check-metrics-export.js'], {
      env: { ...process.env, BASE_URL: base }, timeout: 10000,
    });
    assert.deepEqual(JSON.parse((await check()).stdout).missingSeries, []);
    await mongoose.model('WorkerHeartbeat').updateMany({}, { $set: { heartbeatAt: new Date(0) } });
    const expired = await getOperationsMetricsSnapshot();
    assert.equal(expired.workerHealth.healthy, false);
    assert.deepEqual(expired.workers, {});
    await assert.rejects(check(), (error: any) => {
      assert.equal(error.code, 2);
      assert.deepEqual(JSON.parse(error.stdout).missingSeries, ['socialsky_worker_jobs_total']);
      return true;
    });
    const original = jobService.getMetrics;
    jobService.getMetrics = async () => { throw new Error('fixture dependency offline'); };
    try {
      const failed = await Promise.allSettled([getOperationsMetricsSnapshot(), getOperationsMetricsSnapshot()]);
      assert.ok(failed.every(item => item.status === 'rejected'));
    } finally { jobService.getMetrics = original; }
    assert.equal((await getOperationsMetricsSnapshot()).queues[JOB_QUEUES.VIDEO_PROCESSING].dead, 1);
  });

  await t.test('four independent accounts recover after a session dependency outage', async t => {
    const accounts = Array.from({ length: 4 }, () => new Types.ObjectId());
    await User.collection.insertMany(accounts.map(id => ({
      _id: id, username: 'user_' + id, email: id + '@example.test', isEmailVerified: true,
      tokenVersion: 1, devices: [{ _id: id, isActivated: true }], blockedUsers: [],
    })));
    const tokens = accounts.map(id => jwt.sign({ id, sid: id, tokenVersion: 1 }, env.JWT.SECRET, { expiresIn: '5m' }));
    const latencies: number[] = [];
    const round = (expected: number) => Promise.all(tokens.map(async (token, i) => {
      const start = performance.now();
      const result = await fetch(base + '/api/v1/auth/me', {
        headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(6000),
      });
      const body = await result.json() as any;
      assert.equal(result.status, expected);
      if (expected === 200) {
        assert.equal(body.data.user.id || body.data.user._id, String(accounts[i]));
        latencies.push(performance.now() - start);
      } else assert.equal(body.error.code, 'SESSION_UNAVAILABLE');
    }));
    for (let i = 0; i < 15; i++) await round(200);
    const original = TokenBlacklistService.has;
    TokenBlacklistService.has = async () => { throw new Error('fixture offline'); };
    try { await round(503); } finally { TokenBlacklistService.has = original; }
    for (let i = 0; i < 15; i++) await round(200);
    latencies.sort((a, b) => a - b);
    assert.equal(latencies.length, 120);
    const p = (n: number) => Math.round(latencies[Math.ceil(latencies.length * n / 100) - 1]);
    t.diagnostic(JSON.stringify({ requests: latencies.length, expected503: 4, p50: p(50), p95: p(95), p99: p(99) }));
  });
});
