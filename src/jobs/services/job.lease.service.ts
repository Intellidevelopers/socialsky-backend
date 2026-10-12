import { Types } from 'mongoose';
import { JobModel } from '../models/job.model';
import { JOB_STATUSES } from '../types/job.types';

export class JobLeaseService {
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
}

export const jobLeaseService = new JobLeaseService();
