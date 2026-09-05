import express, { Application, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import mongoose from 'mongoose';
import routes from './routes';
import { redisClient } from './config/redis';

const app: Application = express();

// Middlewares
app.use(helmet());
app.use(cors());
app.use(morgan('dev'));

// Limit JSON and urlencoded body size to prevent memory exhaustion DoS attacks.
// File uploads (images, videos) stream through Multer or direct Cloudflare R2 / Cloudinary presigned URLs.
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Routes
app.use('/api/v1', routes);

// Health & Readiness Check
app.get('/health', (req: Request, res: Response) => {
  const isDbReady = mongoose.connection.readyState === 1;
  const isRedisReady = redisClient.isOpen;

  const isHealthy = isDbReady;
  const statusCode = isHealthy ? 200 : 503;

  res.status(statusCode).json({
    status: isHealthy ? 'UP' : 'DEGRADED',
    timestamp: new Date().toISOString(),
    services: {
      database: isDbReady ? 'connected' : 'disconnected',
      redis: isRedisReady ? 'connected' : 'disconnected',
    },
  });
});

// Error handling middleware
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  if (err?.message === 'Request aborted' || req.destroyed) {
    // Client or reverse proxy disconnected before upload finished
    console.warn(`[Client Aborted]: Upload was aborted (${req.method} ${req.originalUrl})`);
    return;
  }

  const statusCode = err.statusCode || 500;
  
  if (statusCode === 500) {
    console.error('[Internal Server Error]:', err);
  }

  res.status(statusCode).json({
    status: 'error',
    statusCode,
    message: err.message || 'Internal Server Error',
  });
});

export default app;
