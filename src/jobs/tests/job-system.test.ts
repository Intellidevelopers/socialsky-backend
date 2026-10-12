import test from 'node:test';
import assert from 'node:assert/strict';
import { JOB_TYPES } from '../constants/job-types';
import { buildClaimFilter, buildClaimSort } from '../services/job.claim.service';
import { calculateRetryDelayMs, shouldRetryJob } from '../services/job.retry.service';

test('retry delay uses exponential backoff capped at max delay', () => {
  assert.equal(calculateRetryDelayMs(1, 5000, 60000), 5000);
  assert.equal(calculateRetryDelayMs(2, 5000, 60000), 10000);
  assert.equal(calculateRetryDelayMs(3, 5000, 60000), 20000);
  assert.equal(calculateRetryDelayMs(10, 5000, 60000), 60000);
});

test('retry decision stops when max attempts is reached', () => {
  assert.equal(shouldRetryJob(1, 3), true);
  assert.equal(shouldRetryJob(2, 3), true);
  assert.equal(shouldRetryJob(3, 3), false);
});

test('claim filter selects ready pending jobs and stale processing jobs', () => {
  const now = new Date('2026-10-11T00:00:00.000Z');
  const filter = buildClaimFilter(now, [JOB_TYPES.SEND_PUSH_NOTIFICATION]);

  assert.deepEqual(filter.type, { $in: [JOB_TYPES.SEND_PUSH_NOTIFICATION] });
  assert.deepEqual(filter.$or, [
    {
      status: 'pending',
      availableAt: { $lte: now },
    },
    {
      status: 'processing',
      lockExpiresAt: { $lte: now },
    },
  ]);
});

test('claim sort prioritizes higher priority and older jobs first', () => {
  assert.deepEqual(buildClaimSort(), {
    priority: 1,
    availableAt: 1,
    createdAt: 1,
    _id: 1,
  });
});
