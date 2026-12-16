import crypto from 'crypto';
import os from 'os';
import { env } from '../../config/env';
import logger from '../../shared/logger';
import { JobType } from '../constants/job-types';
import { MongoJobChangeStream } from '../infrastructure/change-stream';
import { JobModelDocument } from '../models/job.model';
import { jobService } from '../services/job.service';
import { LeaseLostError } from '../services/job.retry.service';
import { JobHandler, JOB_STATUSES } from '../types/job.types';
import {
  recordWorkerActive,
  recordWorkerCompleted,
  recordWorkerFailed,
  registerWorker,
} from '../../shared/workers/worker.metrics';

type WorkerOptions = {
  name: string;
  types: readonly JobType[];
  handlers: Partial<Record<JobType, JobHandler>>;
  concurrency: number;
  leaseMs?: number;
  heartbeatMs?: number;
  recoveryIntervalMs?: number;
  shutdownGraceMs?: number;
};

export class BaseMongoWorker {
  readonly workerId = `${os.hostname()}:${process.pid}:${crypto.randomUUID()}`;

  private readonly leaseMs: number;
  private readonly heartbeatMs: number;
  private readonly recoveryIntervalMs: number;
  private readonly shutdownGraceMs: number;
  private readonly active = new Set<Promise<void>>();
  private readonly changeStream: MongoJobChangeStream;
  private recoveryTimer: NodeJS.Timeout | null = null;
  private stopped = true;
  private draining = false;

  constructor(private readonly options: WorkerOptions) {
    this.leaseMs = options.leaseMs ?? env.JOBS.LEASE_MS;
    this.heartbeatMs = options.heartbeatMs ?? env.JOBS.HEARTBEAT_MS;
    this.recoveryIntervalMs = options.recoveryIntervalMs ?? env.JOBS.RECOVERY_INTERVAL_MS;
    this.shutdownGraceMs = options.shutdownGraceMs ?? 30000;
    this.changeStream = new MongoJobChangeStream(
      options.name,
      options.types,
      () => this.drain().catch((error) => logger.warn(`[jobs:${options.name}] wake drain failed:`, error))
    );
  }

  async start(): Promise<void> {
    if (!this.stopped) return;

    this.stopped = false;
    registerWorker(this.options.name);
    await this.changeStream.start();
    this.recoveryTimer = setInterval(() => {
      this.drain().catch((error) => logger.warn(`[jobs:${this.options.name}] recovery drain failed:`, error));
    }, this.recoveryIntervalMs);
    this.recoveryTimer.unref();

    await this.drain();
    logger.info(`[jobs:${this.options.name}] worker started as ${this.workerId}`);
  }

  async stop(): Promise<void> {
    if (this.stopped) return;

    this.stopped = true;
    if (this.recoveryTimer) {
      clearInterval(this.recoveryTimer);
      this.recoveryTimer = null;
    }
    await this.changeStream.stop();

    await Promise.race([
      Promise.allSettled([...this.active]),
      new Promise((resolve) => setTimeout(resolve, this.shutdownGraceMs)),
    ]);

    logger.info(`[jobs:${this.options.name}] worker stopped`);
  }

  private async drain(): Promise<void> {
    if (this.stopped || this.draining) return;

    this.draining = true;
    try {
      while (!this.stopped && this.active.size < this.options.concurrency) {
        const job = await jobService.claimNextJob({
          // An expired job can be reclaimed by the very same process.
          workerId: this.workerId + ':' + crypto.randomUUID(),
          types: this.options.types,
          leaseMs: this.leaseMs,
        });

        if (!job) break;

        const task = this.runJob(job).catch(() => {
          logger.error('[job] could not persist job state', { jobId: job._id.toString() });
        });
        this.active.add(task);
        task.finally(() => {
          this.active.delete(task);
          this.drain().catch((error) => logger.warn(`[jobs:${this.options.name}] post-job drain failed:`, error));
        });
      }
    } finally {
      this.draining = false;
    }
  }

  private async runJob(job: JobModelDocument): Promise<void> {
    const owner = job.lockedBy;
    if (!owner) throw new LeaseLostError();
    const controller = new AbortController();
    const handler = this.options.handlers[job.type];
    const startedAt = Date.now();
    const workerLabel = this.options.name;
    let heartbeatTimer: NodeJS.Timeout | null = null;

    if (!handler) {
      await jobService.failJob(job._id, owner, new Error(`No handler registered for job type ${job.type}`));
      return;
    }

    recordWorkerActive(workerLabel, {
      processedOn: startedAt,
      attemptsMade: job.attempts,
    });
    logger.info('[job] started', {
      jobId: job._id.toString(),
      jobType: job.type,
      workerId: this.workerId,
      attempt: job.attempts,
    });

    const heartbeat = async () => {
      if (!await jobService.heartbeat(job._id, owner, this.leaseMs)) {
        controller.abort(new LeaseLostError());
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        throw new LeaseLostError();
      }
    };

    try {
      heartbeatTimer = setInterval(() => {
        heartbeat().catch((error) => logger.warn('[job] heartbeat failed', {
          jobId: job._id.toString(),
          jobType: job.type,
          workerId: this.workerId,
          error: error instanceof Error ? error.message : String(error),
        }));
      }, this.heartbeatMs);
      heartbeatTimer.unref();

      await handler(
        {
          ...job.toObject(),
          _id: job._id,
        },
        {
          workerId: owner,
          heartbeat,
          signal: controller.signal,
        }
      );

      if (!await jobService.completeJob(job._id, owner)) throw new LeaseLostError();
      recordWorkerCompleted(workerLabel, {
        processedOn: startedAt,
        finishedOn: Date.now(),
        attemptsMade: job.attempts,
      });
      logger.info('[job] completed', {
        jobId: job._id.toString(),
        jobType: job.type,
        workerId: this.workerId,
        attempt: job.attempts,
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      recordWorkerFailed(workerLabel, {
        processedOn: startedAt,
        finishedOn: Date.now(),
        attemptsMade: job.attempts,
      }, error);
      const nextStatus = await jobService.failJob(job._id, owner, error);
      logger.error(!nextStatus ? '[job] lease lost' : nextStatus === JOB_STATUSES.DEAD ? '[job] dead' : '[job] retrying', {
        jobId: job._id.toString(),
        jobType: job.type,
        workerId: this.workerId,
        attempt: job.attempts,
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
    }
  }
}
