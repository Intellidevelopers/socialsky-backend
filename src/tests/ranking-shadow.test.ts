import test from 'node:test';
import assert from 'node:assert/strict';
import { RankingFeatures } from '../modules/ranking/ranking.interface';
import { RankingReplay, shadowReplay } from '../modules/ranking/shadow';

// Forty judged candidates. Recent, fast-growing creator posts have stronger
// explicit interest overlap but weaker historical watch averages. Inject an
// ineligible all-signals winner with no label and a large body into each pool.
function fixture(): RankingReplay {
  const window = (viewer: number) => ({
    viewer, time: viewer,
    items: Array.from({ length: 41 }, (_, i) => {
      const preferred = i >= 20;
      const watch = i === 40 ? 1 : (preferred ? 0.25 : 0.85);
      const features: RankingFeatures = {
        watchRatio: watch, completionRatio: watch, watchScore: watch, engagementRate: 0.2,
        sharesScore: 0.1, bookmarksScore: 0.05, followScore: 0, relationshipScore: 0.1, freshnessScore: 0.8,
        interestScore: preferred ? 0.7 : 0, viewScore: 0.1, negativeMultiplier: 1, isColdStart: false,
      };
      return {
        id: i + 1, creator: (i + viewer) % 20 + 1, topic: i % 5 + 1, format: 'video' as const,
        eligible: i !== 40, relevant: i === 40 ? null : (viewer + i) % 4 === 0 ? !preferred : preferred,
        bytes: i === 40 ? 50000 : 1000, features
      };
    }),
  });
  return {
    version: 4, train: Array.from({ length: 20 }, (_, i) => window(i + 1)),
    holdout: Array.from({ length: 40 }, (_, i) => window(i + 21))
  };
}

test('disjoint shadow replay measures ordering gains without changing serving or learning from holdout', t => {
  const data = fixture();
  const before = JSON.stringify(data);
  const run = shadowReplay(data);
  t.diagnostic(JSON.stringify(run));
  assert.equal(run.serving, 'rules-4');
  assert.equal(run.baseline.relevance, 0.25);
  assert.equal(run.challenger.relevance, 0.75);
  assert.equal(run.challenger.itemsP95Bytes, 20021);
  assert.equal(run.challenger.creators, 20);
  assert.deepEqual(run.reasons, []);
  assert.equal(JSON.stringify(data), before);
  for (const page of data.holdout) for (const row of page.items) {
    if (row.eligible) row.relevant = !row.relevant;
  }
  const reversed = shadowReplay(data);
  assert.equal(reversed.challenger.relevance, 0.25);
  assert.ok(reversed.reasons.includes('relevance'));
  // An exact five percentage point gain passes. One fewer yes fails.
  for (const page of data.holdout) for (const row of page.items) {
    if (row.eligible) row.relevant = row.id <= 5 || (row.id > 20 && row.id <= 26);
  }
  const boundary = shadowReplay(data);
  assert.equal(boundary.baseline.relevance, 0.25);
  assert.equal(boundary.challenger.relevance, 0.30);
  assert.deepEqual(boundary.reasons, []);
  data.holdout[0].items[25].relevant = false;
  assert.ok(shadowReplay(data).reasons.includes('relevance'));
});

test('no lift, concentrated creators, excess bytes and missing coverage prevent a shadow win', () => {
  const data = fixture();
  for (const page of data.holdout) for (const row of page.items) {
    if (row.eligible) row.relevant = row.id % 2 === 0;
    if (row.id > 20) { row.creator = 1; row.bytes = 2000; }
  }
  const run = shadowReplay(data);
  assert.ok(run.reasons.includes('relevance'));
  assert.ok(run.reasons.includes('diversity'));
  assert.ok(run.reasons.includes('bytes'));
  assert.equal(run.serving, 'rules-4');
  for (const bad of [
    { version: 3 }, { train: [] }, { holdout: data.holdout.slice(0, 2) }, { holdout: [...data.holdout, data.train[0]] },
  ]) assert.throws(() => shadowReplay({ ...data, ...bad }));
  const row = data.holdout[0];
  assert.throws(() => shadowReplay({ ...data, holdout: [{ ...row, time: 2 }, ...data.holdout.slice(1)] }), /follow training/);
  const first = row.items[0];
  for (const invalid of [
    { eligible: null }, { relevant: null }, { bytes: NaN }, { id: row.items[1].id }, { features: { ...first.features, watchScore: Infinity } },
  ]) {
    const broken = fixture();
    Object.assign(broken.holdout[0].items[0], invalid);
    assert.throws(() => shadowReplay(broken));
  }
});
