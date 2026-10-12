import mongoose, { HydratedDocument, Model, Schema } from 'mongoose';
import { ALL_JOB_TYPES, JOB_PRIORITIES } from '../constants/job-types';
import { ALL_JOB_STATUSES, JobRecord, JOB_STATUSES } from '../types/job.types';

export type JobModelDocument = HydratedDocument<JobRecord>;

const JobSchema = new Schema<JobRecord>(
  {
    type: {
      type: String,
      enum: ALL_JOB_TYPES,
      required: true,
      index: true,
    },
    queue: {
      type: String,
      required: true,
      index: true,
    },
    payload: {
      type: Schema.Types.Mixed,
      required: true,
    },
    status: {
      type: String,
      enum: ALL_JOB_STATUSES,
      default: JOB_STATUSES.PENDING,
      required: true,
      index: true,
    },
    priority: {
      type: Number,
      default: JOB_PRIORITIES.NORMAL,
      min: JOB_PRIORITIES.CRITICAL,
      max: JOB_PRIORITIES.LOW,
      required: true,
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
      required: true,
    },
    maxAttempts: {
      type: Number,
      default: 3,
      min: 1,
      required: true,
    },
    availableAt: {
      type: Date,
      default: Date.now,
      required: true,
      index: true,
    },
    lockedAt: {
      type: Date,
      default: null,
    },
    lockExpiresAt: {
      type: Date,
      default: null,
      index: true,
    },
    lockedBy: {
      type: String,
      default: null,
      index: true,
    },
    heartbeatAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    failedAt: {
      type: Date,
      default: null,
    },
    lastError: {
      type: String,
      default: null,
    },
    dedupeKey: {
      type: String,
      default: null,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
    expiresAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    minimize: false,
  }
);

JobSchema.index({ status: 1, availableAt: 1, priority: 1, createdAt: 1 });
JobSchema.index({ status: 1, lockExpiresAt: 1, priority: 1, availableAt: 1 });
JobSchema.index({ type: 1, status: 1, availableAt: 1 });
JobSchema.index({ queue: 1, status: 1, availableAt: 1 });
JobSchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });
JobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const JobModel = (mongoose.models.Job as Model<JobRecord> | undefined)
  || mongoose.model<JobRecord>('Job', JobSchema);
