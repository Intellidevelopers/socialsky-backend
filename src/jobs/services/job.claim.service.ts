import { JobType } from '../constants/job-types';
import { JOB_STATUSES } from '../types/job.types';

export const buildClaimFilter = (
  now: Date,
  types?: readonly JobType[]
): Record<string, unknown> => {
  const filter: Record<string, unknown> = {
    $expr: { $lt: ['$attempts', '$maxAttempts'] },
    $or: [
      {
        status: JOB_STATUSES.PENDING,
        availableAt: { $lte: now },
      },
      {
        status: JOB_STATUSES.PROCESSING,
        lockExpiresAt: { $lte: now },
      },
    ],
  };

  if (types && types.length > 0) {
    filter.type = { $in: [...types] };
  }

  return filter;
};

export const buildClaimSort = () => ({
  priority: 1,
  availableAt: 1,
  createdAt: 1,
  _id: 1,
});
