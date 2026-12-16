// Compile into a fresh tree so a test run cannot replace a running API/worker.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const env = { NODE_ENV: 'test' };
for (const name of ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'FFMPEG_PATH', 'FFPROBE_PATH', 'CI']) {
  if (process.env[name]) env[name] = process.env[name];
}
const uri = process.env.KRUVIQ_TEST_MONGO_URI;
if (uri) {
  if (!/^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/\?replicaSet=rs0$/.test(uri)) {
    throw new Error('Only a disposable loopback replica set is allowed');
  }
  env.KRUVIQ_TEST_MONGO_URI = uri;
}
const run = (args) => {
  const child = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', env });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
  return child.status === 0;
};
const out = fs.mkdtempSync(path.join(root, '.test-dist-'));
try {
  if (run([require.resolve('typescript/bin/tsc'), '--outDir', out])) {
    const files = fs.readdirSync(out, { recursive: true }).filter(name => name.endsWith('.test.js'));
    if (!files.length) throw new Error('No tests found');
    run(['--test', '--test-concurrency=2', '--test-timeout=120000', ...process.argv.slice(2),
      ...files.map(file => path.join(out, file))]);
  }
} finally {
  fs.rmSync(out, { recursive: true, force: true, maxRetries: 3 });
}
