import http from 'http';
import app from './app';
import { env } from './config/env';
import { connectDatabase } from './config/database';
import { connectRedis } from './config/redis';
import { initSocket } from './config/socket';
import logger from './shared/logger';

const server = http.createServer(app);

const startServer = async () => {
  try {
    // Connect to Database
    await connectDatabase();

    // Connect to Redis
    await connectRedis();

    // Initialize Socket.io
    initSocket(server);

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
