// Dry-run by default. A single bounded batch is processed per invocation.
const mongoose = require('mongoose');
const { parseArgs } = require('node:util');

async function main() {
  const { values } = parseArgs({ options: {
    apply: { type: 'boolean' }, limit: { type: 'string' }, after: { type: 'string' },
  } });
  if (!process.env.DB_URI) throw new Error('Set DB_URI explicitly for the intended replica set');
  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
  const { recoverStrandedVideos } = require('../dist/jobs/services/video-recovery.service');
  await mongoose.connect(process.env.DB_URI, { serverSelectionTimeoutMS: 5000 });
  const result = await recoverStrandedVideos({
    apply: values.apply, after: values.after, limit: Number(values.limit ?? 25),
  });
  console.log(JSON.stringify(result, null, 2));
}

main().catch(error => {
  console.error('Video recovery stopped. Check build, DB_URI, replica set, indexes and flags.',
    { code: error.code ?? error.name });
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
