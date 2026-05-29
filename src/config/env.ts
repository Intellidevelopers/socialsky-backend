import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.join(__dirname, '../../.env') });

export const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parseInt(process.env.PORT || '8080', 10),
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:3000',

  DB_URI: process.env.DB_URI || '',
  REDIS_URI: process.env.REDIS_URI?.startsWith('redis') ? process.env.REDIS_URI : `redis://${process.env.REDIS_URI || 'localhost:6379'}`,

  JWT: {
    SECRET: process.env.JWT_SECRET || 'your-super-secret-jwt-key',
    EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
    REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || 'your-refresh-token-secret',
    REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN || '30d',
  },

  SMTP: {
    HOST: process.env.EMAIL_HOST || 'smtp.gmail.com',
    PORT: parseInt(process.env.EMAIL_PORT || '465', 10),
    USER: process.env.EMAIL_USER || '',
    PASS: process.env.EMAIL_PASS || '',
    FROM: process.env.EMAIL_FROM || 'devteamjtech@gmail.com',
  },

  CLOUDINARY: {
    CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME || '',
    API_KEY: process.env.CLOUDINARY_API_KEY || '',
    API_SECRET: process.env.CLOUDINARY_API_SECRET || '',
  },

  AI: {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY || '',
  },

  SOCKET: {
    CORS_ORIGIN: process.env.SOCKET_CORS_ORIGIN || 'http://localhost:3000',
  },
};
