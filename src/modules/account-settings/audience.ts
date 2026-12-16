import { User } from '../auth/auth.schema';
import { NotFoundError, ValidationError } from '../../shared/errors/app-error';

export const audiences = ['public', 'friends', 'private'] as const;
type Audience = typeof audiences[number];

export async function defaultAudience(id: string): Promise<Audience> {
  const user = await User.findOne({ _id: id, deletedAt: null }, '_id defaultAudience').lean();
  if (!user) throw new NotFoundError('Account unavailable');
  return user.defaultAudience === undefined ? 'public' :
    audiences.includes(user.defaultAudience) ? user.defaultAudience : 'private';
}

export async function changeAudience(id: string, body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 ||
      !('audience' in body) || !audiences.some(option => option === body.audience)) {
    throw new ValidationError('Choose Everyone, Friends or Only you');
  }
  const user = await User.findOneAndUpdate(
    { _id: id, deletedAt: null },
    { $set: { defaultAudience: body.audience } },
    { returnDocument: 'after', runValidators: true, projection: '_id defaultAudience' }
  ).lean();
  if (!user) throw new NotFoundError('Account unavailable');
  return user.defaultAudience;
}
