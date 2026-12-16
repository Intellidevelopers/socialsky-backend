import { timingSafeEqual } from 'node:crypto';
import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import routes from './routes';
import { requestContextMiddleware } from './shared/middleware/request-context.middleware';
import { responseEnvelopeMiddleware } from './shared/middleware/response-envelope.middleware';
import { errorHandler } from './shared/middleware/error.middleware';
import { sendSuccess } from './shared/responses/api-response';
import { getOperationsMetricsSnapshot } from './shared/metrics/operations.metrics';
import { renderPrometheusMetrics } from './shared/metrics/prometheus-exporter';

const app: Application = express();

// Middlewares
app.use(helmet());
app.use(cors());
app.use(requestContextMiddleware);
app.use(responseEnvelopeMiddleware);

// Limit JSON and urlencoded body size to prevent memory exhaustion DoS attacks.
// File uploads (images, videos) stream through Multer or direct Cloudflare R2 / Cloudinary presigned URLs.
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Routes
app.use('/api/v1', routes);

// Health & Readiness Check
app.get('/health', (req: Request, res: Response) => {
  const isDbReady = mongoose.connection.readyState === 1;

  const isHealthy = isDbReady;
  const statusCode = isHealthy ? 200 : 503;

  sendSuccess(res, {
    status: isHealthy ? 'UP' : 'DEGRADED',
    timestamp: new Date().toISOString(),
    services: {
      database: isDbReady ? 'connected' : 'disconnected',
    },
  }, { statusCode });
});

// Keep the minimal liveness route public. Detailed samples require a separate
// collector token, with no implicit trust in forwarded client addresses.
app.use(['/health/metrics', '/metrics'], (req, res, next) => {
  const token = process.env.METRICS_TOKEN;
  const expected = Buffer.from('Bearer ' + token);
  const sent = Buffer.from(req.headers.authorization || '');
  if (!token || token.length < 32 || sent.length !== expected.length || !timingSafeEqual(sent, expected)) {
    res.sendStatus(401);
    return;
  }
  res.set('Cache-Control', 'no-store');
  next();
});

app.get('/health/metrics', async (req: Request, res: Response) => {
  const metrics = await getOperationsMetricsSnapshot();
  sendSuccess(res, metrics);
});

app.get('/metrics', async (req: Request, res: Response) => {
  const metrics = await getOperationsMetricsSnapshot();
  res
    .type('text/plain; version=0.0.4; charset=utf-8')
    .send(renderPrometheusMetrics(metrics));
});

// Error handling middleware
app.use(errorHandler);

export default app;
