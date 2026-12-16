// node -r ts-node/register/transpile-only scripts/benchmark-ranking.cjs
// Uses actual feature/scoring/diversity code, no API or database.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const ts = require('typescript');
const { Types } = require('mongoose');
const { featureService } = require('../src/modules/ranking/feature.service');
const { scoringService } = require('../src/modules/ranking/scoring.service');
const { diversityService } = require('../src/modules/ranking/diversity.service');

// Keep everything except the previously linear membership test identical.
const file = require.resolve('../src/modules/ranking/feature.service');
const source = readFileSync(file, 'utf8');
const legacy = source.replace(/context\.followingSet \?\?=[^;]+;\s*const isFollowed = [^;]+;/,
  'const isFollowed = context.followingIds.some(id => id.toString() === authorIdStr);');
assert.notEqual(legacy, source);
const baseline = {};
const code = ts.transpileModule(legacy, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
new Function('exports', 'require', code)(baseline, createRequire(file));
Date.now = () => 1800000000000;
const id = n => new Types.ObjectId(n.toString(16).padStart(24, '0'));
const rows = Array.from({length: 150}, (_, i) => ({
  _id: i, user: { _id: id(1 + i % 20) }, mediaType: 'video', mediaDuration: 15, views: 100,
  createdAt: new Date(Date.now() - i * 60000), hashtags: ['music' + (i % 10)],
}));
const follows = Array.from({length: 1000}, (_, i) => id(500 + i));
const rank = (features, followingIds) => {
  const context = { followingIds, interests: ['music'] };
  const sorted = rows.map(row => scoringService.scoreForYouCandidate(row, features.extractFeatures(row, context)))
    .sort((a, b) => b.finalScore - a.finalScore);
  return diversityService.enforceMediaTypeDiversity(diversityService.enforceHashtagDiversity(
    diversityService.enforceCreatorDiversity(sorted)));
};
for (const ids of [[], follows, [...follows, id(1), id(3), id(12)]]) {
  const before = rank(baseline.featureService, ids);
  assert.equal(before.length, rows.length);
  assert.deepEqual(rank(featureService, ids), before);
}
const samples = { before: [], after: [] };
const services = { before: baseline.featureService, after: featureService };
for (let i = -10; i < 50; i++) {
  for (const kind of i % 2 ? ['after', 'before'] : ['before', 'after']) {
    const start = performance.now();
    const result = rank(services[kind], follows);
    const elapsed = performance.now() - start;
    assert.equal(result.length, rows.length);
    if (i >= 0) samples[kind].push(elapsed);
  }
}
const quantiles = ms => {
  ms.sort((a, b) => a - b);
  return { p50: ms[24], p95: ms[47] };
};
const before = quantiles(samples.before);
const after = quantiles(samples.after);
console.log(JSON.stringify({ node: process.version, n: 50, before, after, reduction: 1 - after.p95 / before.p95 }));
assert.ok(after.p95 <= before.p95 * 0.5);
