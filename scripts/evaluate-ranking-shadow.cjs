// Offline, aggregate-only replay. Run from an API checkout with
// node -r ts-node/register/transpile-only scripts/evaluate-ranking-shadow.cjs <snapshot.json>
const fs = require('node:fs');
const { shadowReplay } = require('../src/modules/ranking/shadow');

try {
  const file = process.argv[2];
  if (!file || process.argv.length !== 3) throw Error();
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 32 * 1024 ** 2) throw Error();
  const report = shadowReplay(JSON.parse(fs.readFileSync(file, 'utf8')));
  console.log(JSON.stringify(report, null, 2));
  if (report.reasons.length) process.exitCode = 2;
} catch {
  // Parse exceptions can contain private fragments from an unreviewed file.
  console.error('Replay rejected. Verify the local file, version, size, split and label coverage in P3-RANKING.md.');
  process.exitCode = 1;
}
