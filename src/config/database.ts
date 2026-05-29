import mongoose from 'mongoose';
import { env } from './env';
import logger from '../shared/logger';

export const connectDatabase = async () => {
  try {
    const conn = await mongoose.connect(env.DB_URI);
    logger.info(`MongoDB Connected: ${conn.connection.host}`);
  } catch (error) {
    logger.error('Error connecting to database:', error);
    process.exit(1);
  }
};
