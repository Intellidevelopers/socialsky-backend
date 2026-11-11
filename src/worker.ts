import { env } from './config/env';
import { connectDatabase, disconnectDatabase } from './config/database';
import { mongoWorkerManager } from './jobs/infrastructure/worker-manager';
import logger from './shared/logger';
import { installMongoQueryMetrics } from './shared/metrics/mongo.metrics';

// The HTTP app registers this model through its routes. The standalone worker
// also queries Post, whose query middleware populates `sound`, so it must load
// the model explicitly before processing media jobs.
import './modules/sounds/sound.schema';

let isShuttingDown = false;

const validateJobEnvironment = () => {
  if (env.JOBS.SYSTEM !== 'mongodb') {
    throw new Error(`Unsupported JOB_SYSTEM=${env.JOBS.SYSTEM}. Use JOB_SYSTEM=mongodb.`);
  }

  const numericValues: Record<string, number> = {
    JOB_CONCURRENCY: env.JOBS.CONCURRENCY,
    JOB_MEDIA_CONCURRENCY: env.JOBS.MEDIA_CONCURRENCY,
    JOB_ANALYTICS_CONCURRENCY: env.JOBS.ANALYTICS_CONCURRENCY,
    JOB_NOTIFICATION_CONCURRENCY: env.JOBS.NOTIFICATION_CONCURRENCY,
    JOB_CLEANUP_CONCURRENCY: env.JOBS.CLEANUP_CONCURRENCY,
    JOB_LEASE_MS: env.JOBS.LEASE_MS,
    JOB_HEARTBEAT_MS: env.JOBS.HEARTBEAT_MS,
    JOB_RECOVERY_INTERVAL_MS: env.JOBS.RECOVERY_INTERVAL_MS,
    JOB_MAX_ATTEMPTS: env.JOBS.MAX_ATTEMPTS,
    JOB_RETRY_BASE_DELAY_MS: env.JOBS.RETRY_BASE_DELAY_MS,
    JOB_RETRY_MAX_DELAY_MS: env.JOBS.RETRY_MAX_DELAY_MS,
    JOB_RETENTION_DAYS: env.JOBS.RETENTION_DAYS,
  };

  for (const [name, value] of Object.entries(numericValues)) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`${name} must be a positive number`);
    }
  }

  if (env.JOBS.HEARTBEAT_MS >= env.JOBS.LEASE_MS) {
    throw new Error('JOB_HEARTBEAT_MS must be lower than JOB_LEASE_MS');
  }
};

const startWorker = async () => {
  try {
    validateJobEnvironment();
    installMongoQueryMetrics();
    await connectDatabase();
    await mongoWorkerManager.start();
    logger.info('MongoDB job worker process is running');
  } catch (error) {
    logger.error('Failed to start MongoDB job worker:', error);
    process.exit(1);
  }
};

const gracefulShutdown = async (signal: string) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info(`Worker received ${signal}. Starting graceful shutdown...`);

  const forceExitTimeout = setTimeout(() => {
    logger.error('Worker graceful shutdown timed out. Forcing process exit.');
    process.exit(1);
  }, 30000);
  forceExitTimeout.unref();

  try {
    await mongoWorkerManager.stop();
    await disconnectDatabase();
    logger.info('MongoDB job worker shutdown completed successfully');
    process.exit(0);
  } catch (error) {
    logger.error('Error during MongoDB job worker shutdown:', error);
    process.exit(1);
  }
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

startWorker();
