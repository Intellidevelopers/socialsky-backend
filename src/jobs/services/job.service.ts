import { Types, UpdateQuery } from 'mongoose';
import { env } from '../../config/env';
import {
  ALL_JOB_QUEUES,
  JOB_PRIORITIES,
  JOB_TYPE_TO_QUEUE,
  JobType,
} from '../constants/job-types';
import { JobModel, JobModelDocument } from '../models/job.model';
import {
  ClaimJobOptions,
  CreateJobOptions,
  JobPayload,
  JobRecord,
  JOB_STATUSES,
  JobStatus,
} from '../types/job.types';
import { buildClaimFilter, buildClaimSort } from './job.claim.service';
import { calculateRetryDelayMs, normalizeJobError, shouldRetryJob } from './job.retry.service';

type QueueMetrics = {
  pending: number;
  processing: number;
  completed: number;
  failed: number;
  dead: number;
  waiting: number;
  active: number;
  delayed: number;
  paused: number;
  repeatable: number;
  oldestWaitingAgeMs: number | null;
  oldestActiveAgeMs: number | null;
  latestFailed: {
    id: string;
    name: string;
    attemptsMade: number;
    failedReason: string | null;
    finishedAt: string | null;
  } | null;
};

type QueueMetricMap = Record<string, QueueMetrics>;

const terminalExpiresAt = () => {
  const retentionMs = Math.max(1, env.JOBS.RETENTION_DAYS) * 24 * 60 * 60 * 1000;
  return new Date(Date.now() + retentionMs);
};

const isDuplicateKeyError = (error: unknown): boolean => {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && Number((error as { code?: unknown }).code) === 11000;
};

export class JobService {
  async enqueue<T extends JobType>(
    type: T,
    payload: JobPayload<T>,
    options: CreateJobOptions = {}
  ): Promise<JobModelDocument> {
    const now = new Date();
    const availableAt = options.availableAt
      ?? new Date(now.getTime() + Math.max(0, options.delayMs ?? 0));
    const queue = options.queue ?? JOB_TYPE_TO_QUEUE[type];

    const record: Omit<JobRecord<T>, '_id'> = {
      type,
      queue,
      payload,
      status: JOB_STATUSES.PENDING,
      priority: options.priority ?? JOB_PRIORITIES.NORMAL,
      attempts: 0,
      maxAttempts: options.maxAttempts ?? env.JOBS.MAX_ATTEMPTS,
      availableAt,
      lockedAt: null,
      lockExpiresAt: null,
      lockedBy: null,
      heartbeatAt: null,
      completedAt: null,
      failedAt: null,
      lastError: null,
      dedupeKey: options.dedupeKey ?? null,
      metadata: options.metadata ?? {},
      expiresAt: null,
      createdAt: now,
      updatedAt: now,
    };

    try {
      return await JobModel.create(record);
    } catch (error) {
      if (options.dedupeKey && isDuplicateKeyError(error)) {
        const existing = await JobModel.findOne({ dedupeKey: options.dedupeKey }).exec();
        if (existing) return existing;
      }

      throw error;
    }
  }

  async claimNextJob(options: ClaimJobOptions): Promise<JobModelDocument | null> {
    const now = new Date();
    const lockExpiresAt = new Date(now.getTime() + options.leaseMs);
    const filter = buildClaimFilter(now, options.types);
    const update: UpdateQuery<JobRecord> = {
      $set: {
        status: JOB_STATUSES.PROCESSING,
        lockedBy: options.workerId,
        lockedAt: now,
        lockExpiresAt,
        heartbeatAt: now,
      },
      $inc: {
        attempts: 1,
      },
    };

    return JobModel.findOneAndUpdate(filter, update, {
      returnDocument: 'after',
      sort: buildClaimSort(),
    }).exec();
  }

  async completeJob(jobId: Types.ObjectId | string, workerId: string): Promise<boolean> {
    const now = new Date();
    const result = await JobModel.updateOne(
      {
        _id: jobId,
        lockedBy: workerId,
        status: JOB_STATUSES.PROCESSING,
      },
      {
        $set: {
          status: JOB_STATUSES.COMPLETED,
          completedAt: now,
          expiresAt: terminalExpiresAt(),
        },
        $unset: {
          lockedAt: '',
          lockExpiresAt: '',
          lockedBy: '',
          heartbeatAt: '',
        },
      }
    );

    return result.modifiedCount === 1;
  }

  async failJob(jobId: Types.ObjectId | string, workerId: string, error: unknown): Promise<JobStatus | null> {
    const job = await JobModel.findOne({
      _id: jobId,
      lockedBy: workerId,
      status: JOB_STATUSES.PROCESSING,
    }).exec();

    if (!job) return null;

    const now = new Date();
    const lastError = normalizeJobError(error);
    const shouldRetry = shouldRetryJob(job.attempts, job.maxAttempts);
    const nextStatus = shouldRetry ? JOB_STATUSES.PENDING : JOB_STATUSES.DEAD;
    const retryDelayMs = calculateRetryDelayMs(
      job.attempts,
      env.JOBS.RETRY_BASE_DELAY_MS,
      env.JOBS.RETRY_MAX_DELAY_MS
    );

    const update: UpdateQuery<JobRecord> = {
      $set: {
        status: nextStatus,
        failedAt: now,
        lastError,
        availableAt: shouldRetry ? new Date(now.getTime() + retryDelayMs) : job.availableAt,
        expiresAt: shouldRetry ? null : terminalExpiresAt(),
      },
      $unset: {
        lockedAt: '',
        lockExpiresAt: '',
        lockedBy: '',
        heartbeatAt: '',
      },
    };

    await JobModel.updateOne(
      {
        _id: jobId,
        lockedBy: workerId,
        status: JOB_STATUSES.PROCESSING,
      },
      update
    );

    return nextStatus;
  }

  async heartbeat(jobId: Types.ObjectId | string, workerId: string, leaseMs: number): Promise<boolean> {
    const now = new Date();
    const result = await JobModel.updateOne(
      {
        _id: jobId,
        lockedBy: workerId,
        status: JOB_STATUSES.PROCESSING,
      },
      {
        $set: {
          heartbeatAt: now,
          lockExpiresAt: new Date(now.getTime() + leaseMs),
        },
      }
    );

    return result.modifiedCount === 1;
  }

  async getMetrics(): Promise<QueueMetricMap> {
    const now = new Date();
    const metrics: QueueMetricMap = {};

    for (const queue of ALL_JOB_QUEUES) {
      metrics[queue] = {
        pending: 0,
        processing: 0,
        completed: 0,
        failed: 0,
        dead: 0,
        waiting: 0,
        active: 0,
        delayed: 0,
        paused: 0,
        repeatable: 0,
        oldestWaitingAgeMs: null,
        oldestActiveAgeMs: null,
        latestFailed: null,
      };
    }

    type CountRow = {
      _id: {
        queue: string;
        status: JobStatus;
      };
      count: number;
    };

    const counts = await JobModel.aggregate<CountRow>([
      {
        $group: {
          _id: {
            queue: '$queue',
            status: '$status',
          },
          count: { $sum: 1 },
        },
      },
    ]);

    for (const row of counts) {
      const queueMetric = metrics[row._id.queue] ?? {
        pending: 0,
        processing: 0,
        completed: 0,
        failed: 0,
        dead: 0,
        waiting: 0,
        active: 0,
        delayed: 0,
        paused: 0,
        repeatable: 0,
        oldestWaitingAgeMs: null,
        oldestActiveAgeMs: null,
        latestFailed: null,
      };

      queueMetric[row._id.status] = row.count;
      metrics[row._id.queue] = queueMetric;
    }

    await Promise.all(
      Object.keys(metrics).map(async (queue) => {
        const queueMetric = metrics[queue];
        const readyPendingFilter: Record<string, unknown> = {
          queue,
          status: JOB_STATUSES.PENDING,
          availableAt: { $lte: now },
        };
        const delayedFilter: Record<string, unknown> = {
          queue,
          status: JOB_STATUSES.PENDING,
          availableAt: { $gt: now },
        };

        const [waiting, delayed, oldestWaiting, oldestActive, latestFailed] = await Promise.all([
          JobModel.countDocuments(readyPendingFilter),
          JobModel.countDocuments(delayedFilter),
          JobModel.findOne(readyPendingFilter).sort({ availableAt: 1, createdAt: 1 }).select('availableAt createdAt').lean(),
          JobModel.findOne({ queue, status: JOB_STATUSES.PROCESSING }).sort({ lockedAt: 1 }).select('lockedAt').lean(),
          JobModel.findOne({ queue, status: { $in: [JOB_STATUSES.FAILED, JOB_STATUSES.DEAD] } })
            .sort({ failedAt: -1, updatedAt: -1 })
            .select('type attempts lastError failedAt updatedAt')
            .lean(),
        ]);

        queueMetric.waiting = waiting;
        queueMetric.delayed = delayed;
        queueMetric.active = queueMetric.processing;
        queueMetric.oldestWaitingAgeMs = oldestWaiting?.availableAt
          ? now.getTime() - new Date(oldestWaiting.availableAt).getTime()
          : null;
        queueMetric.oldestActiveAgeMs = oldestActive?.lockedAt
          ? now.getTime() - new Date(oldestActive.lockedAt).getTime()
          : null;
        queueMetric.latestFailed = latestFailed?._id
          ? {
              id: latestFailed._id.toString(),
              name: String(latestFailed.type),
              attemptsMade: Number(latestFailed.attempts || 0),
              failedReason: latestFailed.lastError ?? null,
              finishedAt: latestFailed.failedAt
                ? new Date(latestFailed.failedAt).toISOString()
                : new Date(latestFailed.updatedAt).toISOString(),
            }
          : null;
      })
    );

    return metrics;
  }
}

export const jobService = new JobService();
