import { Types } from 'mongoose';
import { User } from '../auth/auth.schema';
import { GuardianPairModel } from './guardian.schema';

// Recheck relationships and both block lists at delivery, including queued pushes.
export async function guardianNoticeAllowed(a: string, b: string) {
  if (!Types.ObjectId.isValid(a) || !Types.ObjectId.isValid(b) || a === b) return false;
  const key = [a, b].sort().join(':');
  const [relationship, first, second] = await Promise.all([
    GuardianPairModel.exists({ key, $or: [{ state: 'active' }, { state: 'pending', expiresAt: { $gt: new Date() } }] }),
    User.exists({ _id: a, isEmailVerified: true, deletedAt: null, suspendedAt: null, blockedUsers: { $ne: new Types.ObjectId(b) } }),
    User.exists({ _id: b, isEmailVerified: true, deletedAt: null, suspendedAt: null, blockedUsers: { $ne: new Types.ObjectId(a) } }),
  ]);
  return !!relationship && !!first && !!second;
}
