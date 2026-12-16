import { signingKeys } from '../config/signing-keys';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFile } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { promisify } from 'node:util';

test('failure smoke bounds stalled bodies, reports a failed case and finishes', async t => {
  const server = http.createServer((_req, res) => { res.write('{"partial":'); });
  server.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  await assert.rejects(promisify(execFile)(process.execPath, ['scripts/failure-smoke.js'], {
    env: { ...process.env, SMOKE_TIMEOUT_MS: '150', BASE_URL: base }, timeout: 5000,
  }), (error: any) => {
    assert.equal(error.code, 2);
    const report = JSON.parse(error.stdout);
    assert.deepEqual(report.summary, { passed: 0, skipped: 6, failed: 1 });
    assert.ok(report.results[0].durationMs < 3000);
    return true;
  });
});

test('test smoke refuses external hosts before connecting', () => {
  const child = spawnSync(process.execPath, ['scripts/failure-smoke.js'], {
    env: { ...process.env, BASE_URL: 'https://example.invalid', SMOKE_STAGING_ORIGIN: 'https://example.invalid' },
    encoding: 'utf8', timeout: 5000,
  });
  assert.equal(child.status, 2);
  assert.match(JSON.parse(child.stdout).results[0].error, /loopback/);
});

test('production requires independent nontrivial keys, local defaults change on restart', () => {
  const env = { NODE_ENV: 'production', JWT_SECRET: randomBytes(32).toString('hex') };
  assert.throws(() => signingKeys({ NODE_ENV: 'production' }));
  assert.throws(() => signingKeys(env));
  assert.throws(() => signingKeys({ ...env, JWT_REFRESH_SECRET: 'a'.repeat(48) }));
  assert.throws(() => signingKeys({ ...env, JWT_REFRESH_SECRET: env.JWT_SECRET }));
  assert.equal(signingKeys({ ...env, JWT_REFRESH_SECRET: randomBytes(32).toString('hex') }).secret, env.JWT_SECRET);
  assert.notEqual(signingKeys({}).secret, signingKeys({}).secret);
});
