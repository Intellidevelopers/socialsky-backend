import { Types } from 'mongoose';
import { User } from '../auth/auth.schema';
import { visibleAuthorIds } from '../../shared/services/audience.service';
import { AppError, NotFoundError, ValidationError } from '../../shared/errors/app-error';
import { notificationService } from '../notifications/notifications.service';
import { GuardianPairModel } from './guardian.schema';

const active = { isEmailVerified: true, deletedAt: null, suspendedAt: null };
const absent = () => new NotFoundError('This family invitation or pairing is no longer available.');
const changed = () => new AppError({ code: 'PAIRING_CHANGED', message: 'This pairing changed. Refresh and try again.', statusCode: 409 });
const keyFor = (a: string, b: string) => [a, b].sort().join(':');
async function allowed(a: string, b: string) {
  if (a === b) throw absent();
  const [first, second] = await Promise.all([
    User.exists({ _id: a, ...active, blockedUsers: { $ne: new Types.ObjectId(b) } }),
    User.exists({ _id: b, ...active, blockedUsers: { $ne: new Types.ObjectId(a) } }),
  ]);
  if (!first || !second) throw absent();
}
async function notify(sender: string, recipient: string, text: string) {
  await notificationService.createNotification({ sender: new Types.ObjectId(sender), recipient: new Types.ObjectId(recipient), type: 'family_pairing', text });
}

export async function list(owner: string) {
  const rows = await GuardianPairModel.find({ $or: [{ guardian: owner }, { teen: owner }] }).lean();
  const live = rows.filter(row => row.state === 'active' || (row.expiresAt && row.expiresAt.getTime() > Date.now()));
  const result = [];
  for (const row of live) {
    const peerId = String(String(row.guardian) === owner ? row.teen : row.guardian);
    try { await allowed(owner, peerId); } catch { continue; }
    const peer = await User.findOne({ _id: peerId, ...active }).select('username fullName profilePhoto').lean();
    if (!peer?.username) continue;
    result.push({ id: String(row._id), role: String(row.guardian) === owner ? 'guardian' : 'teen', state: row.state,
      incoming: String(row.recipient) === owner, expiresAt: row.expiresAt ?? null,
      peer: { id: peerId, username: peer.username, fullName: peer.fullName ?? null, profilePhoto: peer.profilePhoto ?? null },
      proposal: row.proposal ?? null });
  }
  return result;
}

export async function invite(owner: string, target: string, role: 'guardian' | 'teen') {
  if (owner === target) throw new ValidationError('Choose another account.');
  await allowed(owner, target);
  if (!(await visibleAuthorIds(owner, [target], true)).has(target)) throw absent();
  const key = keyFor(owner, target);
  await GuardianPairModel.deleteOne({ key, state: 'pending', expiresAt: { $lte: new Date() } });
  try {
    await GuardianPairModel.create({ key, guardian: role === 'guardian' ? owner : target, teen: role === 'teen' ? owner : target,
      invitedBy: owner, recipient: target, state: 'pending', expiresAt: new Date(Date.now() + 7 * 86400000) });
  } catch (error: any) { if (error?.code === 11000) throw changed(); throw error; }
  await notify(owner, target, 'sent you a Family Pairing invitation.');
  return list(owner);
}

export async function accept(owner: string, id: string) {
  const row = await GuardianPairModel.findOne({ _id: id, recipient: owner, state: 'pending', expiresAt: { $gt: new Date() } }).lean();
  if (!row) throw absent();
  await allowed(owner, String(row.invitedBy));
  const result = await GuardianPairModel.updateOne({ _id: id, recipient: owner, state: 'pending', expiresAt: { $gt: new Date() } }, { $set: { state: 'active' }, $unset: { expiresAt: 1 } });
  if (!result.modifiedCount) throw changed();
  await notify(owner, String(row.invitedBy), 'accepted your Family Pairing invitation.');
  return list(owner);
}

export type Changes = { dailyMinutes?: number; privateAccount?: boolean; messageRequests?: 'everyone' | 'followers' | 'nobody' };
export async function propose(owner: string, id: string, changes: Changes) {
  const row = await GuardianPairModel.findOne({ _id: id, guardian: owner, state: 'active' }).lean();
  if (!row) throw absent();
  await allowed(owner, String(row.teen));
  const proposal = { id: new Types.ObjectId().toHexString(), ...changes };
  const result = await GuardianPairModel.updateOne({ _id: id, guardian: owner, state: 'active', proposal: { $exists: false } }, { $set: { proposal } });
  if (!result.modifiedCount) throw changed();
  await notify(owner, String(row.teen), 'suggested changes to your Family Pairing settings.');
  return list(owner);
}

export async function decide(owner: string, id: string, proposalId: string, approve: boolean) {
  const row = await GuardianPairModel.findOne({ _id: id, teen: owner, state: 'active', 'proposal.id': proposalId }).lean();
  if (!row?.proposal) throw absent();
  await allowed(owner, String(row.guardian));
  await User.db.transaction(async session => {
    const current = await GuardianPairModel.findOneAndUpdate({ _id: id, teen: owner, state: 'active', 'proposal.id': proposalId }, { $unset: { proposal: 1 } }, { session, returnDocument: 'before' }).lean();
    if (!current?.proposal) throw changed();
    const peer = await User.findOne({ _id: current.guardian, ...active, blockedUsers: { $ne: new Types.ObjectId(owner) } }).session(session).lean();
    if (!peer) throw absent();
    if (approve) {
      const update: Record<string, unknown> = {};
      if (current.proposal.dailyMinutes !== undefined) update['wellbeing.dailyMinutes'] = current.proposal.dailyMinutes;
      if (current.proposal.privateAccount !== undefined) update['privacy.privateAccount'] = current.proposal.privateAccount;
      if (current.proposal.messageRequests !== undefined) update['privacy.messageRequests'] = current.proposal.messageRequests;
      const result = await User.updateOne({ _id: owner, ...active, blockedUsers: { $ne: current.guardian } }, { $set: update }, { session, runValidators: true });
      if (!result.matchedCount) throw absent();
    }
  });
  await notify(owner, String(row.guardian), approve ? 'approved your suggested settings.' : 'declined your suggested settings.');
  return list(owner);
}

export async function remove(owner: string, id: string) {
  const result = await GuardianPairModel.deleteOne({ _id: id, $or: [{ guardian: owner }, { teen: owner }] });
  if (!result.deletedCount) throw absent();
  return list(owner);
}
