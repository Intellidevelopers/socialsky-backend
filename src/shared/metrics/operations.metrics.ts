import { getWorkerReport } from '../../jobs/services/worker-health.service';
import mongoose from 'mongoose';
import { cacheService } from '../services/cache.service';
import { queueService } from '../queues/queue.service';
import { getApiRequestMetrics } from './api.metrics';
import { getMongoQueryMetrics } from './mongo.metrics';
import { getHomeMetrics } from '../../modules/ranking/home.metrics';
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
  workerHealth: Awaited<ReturnType<typeof getWorkerReport>>['workerHealth'];
  workers: Awaited<ReturnType<typeof getWorkerReport>>['workers'];
  api: ReturnType<typeof getApiRequestMetrics>;
  sockets: ReturnType<typeof getSocketMetrics>;
  home: ReturnType<typeof getHomeMetrics>;
  playback: ReturnType<typeof getPlaybackTelemetryMetrics>;
};

let inFlight: Promise<OperationsMetricsSnapshot> | undefined;

// Both HTTP formats can share a concurrent collection. The next scrape after
// completion or failure always rechecks the database and heartbeat freshness.
export function getOperationsMetricsSnapshot() {
  return inFlight ??= collectSnapshot().finally(() => { inFlight = undefined; });
}

async function collectSnapshot(): Promise<OperationsMetricsSnapshot> {
  const isDbReady = mongoose.connection.readyState === 1;

  const [queues, report] = isDbReady ?
    await Promise.all([queueService.getMetrics(), getWorkerReport()]) :
    [{}, { workerHealth: { healthy: false, lastHeartbeatAt: null, staleAfterMs: 60000 }, workers: {} }];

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
    ...report,
    api: getApiRequestMetrics(),
    sockets: getSocketMetrics(),
    home: getHomeMetrics(),
    playback: getPlaybackTelemetryMetrics(),
  };
}
