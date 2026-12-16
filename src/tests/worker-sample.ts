import mongoose from 'mongoose';
import { reportWorkerHealth } from '../jobs/services/worker-health.service';
import { recordWorkerActive, recordWorkerCompleted, recordWorkerFailed } from '../shared/workers/worker.metrics';

async function run() {
  const uri = process.env.KRUVIQ_TEST_MONGO_URI;
  const dbName = process.env.TEST_DB_NAME;
  if (!process.send || process.env.NODE_ENV !== 'test' || !uri ||
      !/^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri) ||
      !dbName || !/^test_ops_[a-f\d]{24}$/.test(dbName)) throw Error('Disposable test process required');
  await mongoose.connect(uri, { dbName, autoCreate: false, autoIndex: false });
  const worker = 'worker-media';
  const processedOn = Date.now() - 200;
  if (process.argv[2] === 'primary') {
    for (const attemptsMade of [1, 2, 3]) {
      const job = { processedOn, finishedOn: processedOn + 20, attemptsMade };
      recordWorkerActive(worker, job);
      if (attemptsMade === 3) recordWorkerCompleted(worker, job);
      else recordWorkerFailed(worker, job, new Error('private-provider-message'));
    }
    recordWorkerActive(worker, { processedOn });
  } else {
    recordWorkerActive(worker, { processedOn });
    recordWorkerCompleted(worker, { processedOn, finishedOn: processedOn + 100 });
  }
  await reportWorkerHealth();
  await reportWorkerHealth();
  await mongoose.disconnect();
}

void run();
