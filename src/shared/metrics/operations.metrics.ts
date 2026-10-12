import mongoose from 'mongoose';
import { cacheService } from '../services/cache.service';
import { queueService } from '../queues/queue.service';
import { getWorkerMetrics } from '../workers/worker.metrics';
import { getApiRequestMetrics } from './api.metrics';
import { getMongoQueryMetrics } from './mongo.metrics';
import { getSocketMetrics } from './socket.metrics';
import { getPlaybackTelemetryMetrics } from '../../modules/playback-telemetry/playback-telemetry.metrics';

export type OperationsMetricsSnapshot = {
  timestamp: string;
  services: {
    database: {
      status: 'connected' | 'disconnected';
      queries: ReturnType<typeof getMongoQueryMetrics>;
    };
  };
  cache: ReturnType<typeof cacheService.getMetrics>;
  queues: Awaited<ReturnType<typeof queueService.getMetrics>>;
  workers: ReturnType<typeof getWorkerMetrics>;
  api: ReturnType<typeof getApiRequestMetrics>;
  sockets: ReturnType<typeof getSocketMetrics>;
  playback: ReturnType<typeof getPlaybackTelemetryMetrics>;
};

export const getOperationsMetricsSnapshot = async (): Promise<OperationsMetricsSnapshot> => {
  const isDbReady = mongoose.connection.readyState === 1;

  const queues = await queueService.getMetrics();

  return {
    timestamp: new Date().toISOString(),
    services: {
      database: {
        status: isDbReady ? 'connected' : 'disconnected',
        queries: getMongoQueryMetrics(),
      },
    },
    cache: cacheService.getMetrics(),
    queues,
    workers: getWorkerMetrics(),
    api: getApiRequestMetrics(),
    sockets: getSocketMetrics(),
    playback: getPlaybackTelemetryMetrics(),
  };
};
