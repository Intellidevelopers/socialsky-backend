import http from 'http';
import app from './app';
import { env } from './config/env';
import { connectDatabase, disconnectDatabase } from './config/database';
import { connectRedis, disconnectRedis } from './config/redis';
import { initSocket, io } from './config/socket';
import logger from './shared/logger';
import { queueService } from './shared/queues/queue.service';
import { startWorkers, stopWorkers } from './shared/workers';

const server = http.createServer(app);
server.requestTimeout = 15 * 60 * 1000; // 15 minutes for large video uploads
server.headersTimeout = 65 * 1000;
server.keepAliveTimeout = 60 * 1000;
let isShuttingDown = false;

const startServer = async () => {
  try {
    // Connect to Database
    await connectDatabase();

    // Connect to Redis
    await connectRedis();

    // Initialize Socket.io
    initSocket(server);

    if (env.QUEUES.ENABLE_WORKERS) {
      logger.info('Background workers enabled; starting workers...');
      try {
        await startWorkers();
        await queueService.scheduleGlobalFeedRefresh();
        await queueService.scheduleTrendingHashtagsRefresh();
        logger.info('Background worker repeat jobs scheduled');
      } catch (error) {
        logger.error('Failed to start background workers:', error);
        // Continue server startup even if workers fail - important for uptime
      }
    } else {
      logger.info('Background workers disabled by ENABLE_QUEUE_WORKERS=false');
    }

    const PORT = env.PORT || 8080;

    server.listen(PORT, () => {
      logger.info(`Server is running on port ${PORT}`);
    });
  } catch (error) {
    logger.error('Error starting server:', error);
    process.exit(1);
  }
};

// ── Graceful Shutdown ──────────────────────────────────────────────────────────
const gracefulShutdown = async (signal: string) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info(`Received ${signal}. Starting graceful shutdown...`);

  // Force exit after 30s timeout
  const forceExitTimeout = setTimeout(() => {
    logger.error('Graceful shutdown timed out. Forcing process exit.');
    process.exit(1);
  }, 30000);
  forceExitTimeout.unref();

  try {
    // 1. Stop accepting new HTTP connections
    await new Promise<void>((resolve) => {
      server.close((err) => {
        if (err) logger.warn('Error closing HTTP server:', err);
        else logger.info('HTTP server closed');
        resolve();
      });
    });

    // 2. Disconnect Socket.io clients
    if (io) {
      await new Promise<void>((resolve) => {
        io.close(() => {
          logger.info('Socket.io connections closed');
          resolve();
        });
      });
    }

    // 3. Stop background workers cleanly
    if (env.QUEUES.ENABLE_WORKERS) {
      await stopWorkers();
    }

    // 4. Disconnect Redis
    await disconnectRedis();

    // 5. Disconnect Database
    await disconnectDatabase();

    logger.info('Graceful shutdown completed successfully');
    process.exit(0);
  } catch (error) {
    logger.error('Error during graceful shutdown:', error);
    process.exit(1);
  }
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

startServer();
