import { inspectCatalog } from './index-catalog';
import mongoose from 'mongoose';
import { env } from './env';
import logger from '../shared/logger';

export const connectDatabase = async () => {
  try {
    const conn = await mongoose.connect(env.DB_URI, {
      maxPoolSize: 50,
      minPoolSize: 10,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
      autoIndex: env.NODE_ENV !== 'production',
    });
    if (env.NODE_ENV === 'production') {
      const catalog = await inspectCatalog(conn.connection.db!);
      if (!catalog.transactional || catalog.missing.length || catalog.conflicts.length) {
        throw new Error('P0 database prerequisites missing. Check the index catalog before starting.');
      }
    }
    logger.info(`MongoDB Connected: ${conn.connection.host} (pool: min 10, max 50)`);
  } catch (error) {
    logger.error('Error connecting to database:', error);
    process.exit(1);
  }
};

export const disconnectDatabase = async () => {
  try {
    await mongoose.disconnect();
    logger.info('MongoDB disconnected cleanly');
  } catch (error) {
    logger.error('Error disconnecting from database:', error);
  }
};
