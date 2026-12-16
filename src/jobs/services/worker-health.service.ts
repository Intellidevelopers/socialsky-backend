import { randomUUID } from 'node:crypto';
import { model, Schema } from 'mongoose';
import { combineWorkerSamples, workerSamples, WorkerSample } from '../../shared/workers/worker.metrics';

export const WORKER_HEARTBEAT_MS = 15_000;
const staleAfterMs = 4 * WORKER_HEARTBEAT_MS;
const instance = randomUUID();

const schema = new Schema({
  _id: { type: String, required: true },
  heartbeatAt: { type: Date, required: true, expires: 300 },
  samples: { type: [Schema.Types.Mixed], default: undefined },
}, { versionKey: false });
const WorkerHeartbeat = model('WorkerHeartbeat', schema);

export async function reportWorkerHealth() {
  await WorkerHeartbeat.updateOne({ _id: instance }, {
    $currentDate: { heartbeatAt: true },
    $set: { samples: workerSamples() },
  }, { upsert: true });
}

export async function removeWorkerHealth() {
  await WorkerHeartbeat.deleteOne({ _id: instance });
}

export async function getWorkerHealth() {
  return (await getWorkerReport()).workerHealth;
}

export async function getWorkerReport() {
  const rows = await WorkerHeartbeat.find({}, 'heartbeatAt samples -_id')
    .sort({ heartbeatAt: -1 }).maxTimeMS(3000).lean();
  const lastHeartbeatAt = rows.length ? rows[0].heartbeatAt : null;
  const cutoff = Date.now() - staleAfterMs;
  const fresh = rows.filter(row => row.heartbeatAt.getTime() > cutoff);
  const samples = fresh.flatMap(row => (row.samples ?? []) as WorkerSample[]);
  return {
    workerHealth: { healthy: fresh.length > 0, lastHeartbeatAt, staleAfterMs },
    workers: combineWorkerSamples(samples),
  };
}
