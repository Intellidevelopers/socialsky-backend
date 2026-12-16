import { ClientSession, Types, UpdateQuery } from 'mongoose';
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
  JobRecordWithId,
  JOB_STATUSES,
  JobStatus,
} from '../types/job.types';
import { buildClaimFilter, buildClaimSort } from './job.claim.service';
import { calculateRetryDelayMs, LeaseLostError, normalizeJobError, PermanentJobError, shouldRetryJob } from './job.retry.service';

const currentLease = (_id: Types.ObjectId | string, lockedBy: string) => ({
  _id, lockedBy, status: JOB_STATUSES.PROCESSING, lockExpiresAt: { $gt: new Date() },
});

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
      // Sparse unique indexes index explicit nulls. Omit the field entirely.
      ...(options.dedupeKey ? { dedupeKey: options.dedupeKey } : {}),
      metadata: options.metadata ?? {},
      expiresAt: null,
      createdAt: now,
      updatedAt: now,
    };

    try {
      if (options.session && options.dedupeKey) {
        // A duplicate-key exception aborts the entire caller transaction.
        return await JobModel.findOneAndUpdate(
          { dedupeKey: options.dedupeKey },
          { $setOnInsert: record },
          { upsert: true, session: options.session, returnDocument: 'after', timestamps: false }
        ).orFail();
      }
      return await new JobModel(record).save({ session: options.session });
    } catch (error) {
      if (!options.session && options.dedupeKey && isDuplicateKeyError(error)) {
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

  // Keep external I/O outside these short transactions. Writing to the claim
  // here makes a concurrent reclaim conflict with any post state change.
  async withLease<T>(job: JobRecordWithId, work: (session: ClientSession) => Promise<T>): Promise<T> {
    if (!job.lockedBy) throw new LeaseLostError();
    const owner = job.lockedBy;
    return JobModel.db.transaction(async (session) => {
      // Check at commit time so a lease expiring during a slow database
      // operation rolls back the entire unit, including a retry enqueue.
      const value = await work(session);
      const result = await JobModel.updateOne(
        { ...currentLease(job._id, owner), attempts: job.attempts },
        { $set: { heartbeatAt: new Date() } }, { session }
      );
      if (result.matchedCount !== 1) throw new LeaseLostError();
      return value;
    });
  }

  async checkpoint(job: JobRecordWithId, metadata: Record<string, unknown>, session?: ClientSession): Promise<void> {
    if (!job.lockedBy) throw new LeaseLostError();
    const result = await JobModel.updateOne(
      { ...currentLease(job._id, job.lockedBy), attempts: job.attempts },
      { $set: { metadata: { ...job.metadata, ...metadata } } },
      { session }
    );
    if (result.matchedCount !== 1) throw new LeaseLostError();
  }

  async expireExhaustedClaims(): Promise<number> {
    const now = new Date();
    const result = await JobModel.updateMany({
      status: JOB_STATUSES.PROCESSING,
      lockExpiresAt: { $lte: now },
      $expr: { $gte: ['$attempts', '$maxAttempts'] },
    }, {
      $set: { status: JOB_STATUSES.DEAD, failedAt: now, expiresAt: terminalExpiresAt(),
        lastError: 'Lease expired during final attempt' },
      $unset: { lockedAt: '', lockExpiresAt: '', lockedBy: '', heartbeatAt: '' },
    });
    return result.modifiedCount;
  }

  async completeJob(jobId: Types.ObjectId | string, workerId: string): Promise<boolean> {
    const now = new Date();
    const result = await JobModel.updateOne(
      currentLease(jobId, workerId),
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
    const job = await JobModel.findOne(currentLease(jobId, workerId)).exec();

    if (!job) return null;

    const now = new Date();
    const lastError = normalizeJobError(error);
    const shouldRetry = !(error instanceof PermanentJobError) && shouldRetryJob(job.attempts, job.maxAttempts);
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

    const result = await JobModel.updateOne(
      { ...currentLease(jobId, workerId), attempts: job.attempts },
      update
    );

    return result.modifiedCount === 1 ? nextStatus : null;
  }

  async heartbeat(jobId: Types.ObjectId | string, workerId: string, leaseMs: number): Promise<boolean> {
    const now = new Date();
    const result = await JobModel.updateOne(
      currentLease(jobId, workerId),
      {
        $set: {
          heartbeatAt: now,
          lockExpiresAt: new Date(now.getTime() + leaseMs),
        },
      }
    );

    return result.matchedCount === 1;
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

    // One pass over the same catalog previously scanned for totals, instead
    // of five further round trips per queue. Report no provider error text.
    const rows = await JobModel.aggregate<{
      _id: { queue: string; status: JobStatus }; count: number; waiting: number;
      oldest: Date | null; locked: Date | null;
      latest: { at: Date; id: unknown; type: string; attempts: number };
    }>([{
      $group: {
        _id: { queue: '$queue', status: '$status' },
        count: { $sum: 1 },
        waiting: { $sum: { $cond: [{ $lte: ['$availableAt', now] }, 1, 0] } },
        oldest: { $min: '$availableAt' },
        locked: { $min: '$lockedAt' },
        latest: { $max: { at: { $ifNull: ['$failedAt', '$updatedAt'] }, id: '$_id', type: '$type', attempts: '$attempts' } },
      },
    }]).option({ maxTimeMS: 3000 });

    for (const row of rows) {
      const { status, queue } = row._id;
      const metric = metrics[queue] ??= {
        pending: 0, processing: 0, completed: 0, failed: 0, dead: 0,
        waiting: 0, active: 0, delayed: 0, paused: 0, repeatable: 0,
        oldestWaitingAgeMs: null, oldestActiveAgeMs: null, latestFailed: null,
      };
      metric[status] = row.count;
      if (status === JOB_STATUSES.PENDING) {
        metric.waiting = row.waiting;
        metric.delayed = row.count - row.waiting;
        if (row.waiting && row.oldest) metric.oldestWaitingAgeMs = now.getTime() - row.oldest.getTime();
      } else if (status === JOB_STATUSES.PROCESSING) {
        metric.active = row.count;
        if (row.locked) metric.oldestActiveAgeMs = now.getTime() - row.locked.getTime();
      } else if ((status === JOB_STATUSES.FAILED || status === JOB_STATUSES.DEAD) && row.latest.at &&
                 (!metric.latestFailed || row.latest.at.toISOString() > String(metric.latestFailed.finishedAt))) {
        metric.latestFailed = {
          id: String(row.latest.id), name: row.latest.type, attemptsMade: row.latest.attempts,
          failedReason: null, finishedAt: row.latest.at.toISOString(),
        };
      }
    }
    return metrics;
  }
}

export const jobService = new JobService();
