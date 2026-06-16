import http from 'http';
import app from './app';
import { env } from './config/env';
import { connectDatabase } from './config/database';
import { connectRedis } from './config/redis';
import { initSocket } from './config/socket';
import logger from './shared/logger';
import { queueService } from './shared/queues/queue.service';
import { startWorkers } from './shared/workers';

const server = http.createServer(app);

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

startServer();
