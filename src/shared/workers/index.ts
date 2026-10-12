import { mongoWorkerManager } from '../../jobs/infrastructure/worker-manager';

export const startWorkers = async () => {
  await mongoWorkerManager.start();
};

export const stopWorkers = async () => {
  await mongoWorkerManager.stop();
};
