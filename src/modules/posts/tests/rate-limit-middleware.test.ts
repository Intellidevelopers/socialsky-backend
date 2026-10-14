import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { rateLimit } from '../../../shared/middleware/rate-limit.middleware';

test('rateLimit middleware executes findOneAndUpdate with standard atomic operators (not array pipeline)', async () => {
  const RateLimitModel = mongoose.models.RateLimit;
  assert.ok(RateLimitModel, 'RateLimit model should be registered');

  const findOneAndUpdateCalls: Array<{ filter: any; update: any; options: any }> = [];
  const originalFindOneAndUpdate = RateLimitModel.findOneAndUpdate;

  try {
    RateLimitModel.findOneAndUpdate = ((filter: any, update: any, options: any) => {
      findOneAndUpdateCalls.push({ filter, update, options });
      return {
        lean: () => Promise.resolve({ count: 1, expiresAt: new Date(Date.now() + 60000) }),
      };
    }) as any;

    const middleware = rateLimit('test:search', 120, 60);
    const req: any = { user: { id: '507f1f77bcf86cd799439011' }, ip: '127.0.0.1' };
    const res: any = {};
    let nextCalled = false;
    let nextError: any = null;

    await middleware(req, res, (err?: any) => {
      nextCalled = true;
      nextError = err;
    });

    assert.equal(nextCalled, true);
    assert.equal(nextError, undefined);
    assert.equal(findOneAndUpdateCalls.length, 1);
    assert.equal(Array.isArray(findOneAndUpdateCalls[0].update), false, 'update argument must NOT be an array');
    assert.ok(findOneAndUpdateCalls[0].update.$inc, 'update must use atomic $inc');
  } finally {
    RateLimitModel.findOneAndUpdate = originalFindOneAndUpdate;
  }
});
