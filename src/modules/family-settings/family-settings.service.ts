import { createHash, randomBytes } from 'node:crypto';
import { ClientSession, Types } from 'mongoose';
import { User } from '../auth/auth.schema';
import { AppError, NotFoundError } from '../../shared/errors/app-error';
import type { Pair } from './family-settings.schema';
import { Follow } from '../follow/follow.schema';
import { filterPeople } from '../../shared/services/audience.service';
import { buildPrefixRange } from '../../shared/search/search-normalize';

const active = { isEmailVerified: true, deletedAt: null, suspendedAt: null };
const owner = (id: string) => ({ _id: id, ...active });
const eligible = (id: string, other: string) => ({
  ...owner(id), blockedUsers: { $ne: new Types.ObjectId(other) },
});
const unavailable = () => new NotFoundError('This invitation is no longer available.');
const changed = () => new AppError({
  code: 'PAIRING_CHANGED', statusCode: 409, message: 'Pairing changed. Refresh to see the latest details.',
});
const free = () => ({ $or: [
  { 'wellbeing.pair': null },
  { 'wellbeing.pair.expiresAt': { $lte: new Date() } },
] });
const digest = (code: string) => createHash('sha256').update(code).digest('hex');
const visible = (pair?: Pair) => pair?.state === 'paired' || (pair?.expiresAt && +pair.expiresAt > Date.now());

// Only return people discoverable to this viewer, including current block and privacy settings.
export async function suggestions(id: string, query: string) {
  const range = buildPrefixRange(query);
  if (query.trim() && !range) return [];
  const following = range ? null : await Follow.find({ follower: id }).select('following').sort({ _id: -1 }).limit(60).lean();
  const candidates = await User.find({
    ...active, _id: following ? { $in: following.map(edge => edge.following), $ne: new Types.ObjectId(id) } : { $ne: new Types.ObjectId(id) },
    username: { $type: 'string', $ne: '' },
    ...(range ? { $or: [{ searchUsername: range }, { searchFullName: range }] } : {}),
  }).select('_id username fullName profilePhoto').sort({ searchUsername: 1, _id: 1 }).limit(60).lean();
  const visible = await filterPeople(id, candidates, row => String(row._id), true);
  return visible.slice(0, 20).map(row => ({ id: String(row._id), username: row.username, fullName: row.fullName ?? null, profilePhoto: row.profilePhoto ?? null }));
}

export type Preferences = {
  dailyMinutes?: number;
  breakMinutes?: number;
  liveViewing?: boolean;
  liveUpdates?: boolean;
};

export async function readSettings(id: string) {
  const user = await User.findOne(owner(id)).select('wellbeing notifications').lean();
  if (!user) throw new NotFoundError();
  const prefs = user.wellbeing;
  const pair = prefs?.pair;
  let family = null;
  if (pair && visible(pair)) {
    const peer = pair.peer && await User.findOne({
      ...eligible(String(pair.peer), id), 'wellbeing.pair.id': pair.id, 'wellbeing.pair.peer': id,
    }).select('username').lean();
    // Never return an unverified display name or a stale partner's identity.
    if (pair.state === 'invite' || peer?.username && await User.exists(eligible(id, String(pair.peer)))) {
      family = {
        id: pair.id, state: pair.state, minutes: pair.minutes,
        expiresAt: pair.expiresAt ?? null, username: peer?.username ?? null,
      };
    } else {
      await User.updateOne({ _id: id, 'wellbeing.pair.id': pair.id }, { $unset: { 'wellbeing.pair': 1 } });
    }
  }
  return {
    dailyMinutes: prefs?.dailyMinutes ?? 0, breakMinutes: prefs?.breakMinutes ?? 0,
    liveViewing: prefs?.liveViewing ?? true, liveUpdates: user.notifications?.liveUpdates ?? true,
    creatorUpdates: user.notifications?.creatorUpdates ?? true, pauseAll: user.notifications?.pauseAll ?? false,
    family,
  };
}

export async function saveSettings(id: string, changes: Preferences) {
  const update: Record<string, number | boolean> = {};
  for (const field of ['dailyMinutes', 'breakMinutes', 'liveViewing', 'liveUpdates'] as const) {
    const value = changes[field];
    if (value !== undefined) update[field === 'liveUpdates' ? 'notifications.liveUpdates' : 'wellbeing.' + field] = value;
  }
  const result = await User.updateOne(owner(id), { $set: update }, { runValidators: true });
  if (!result.matchedCount) throw new NotFoundError();
  return readSettings(id);
}

// Address the inviter by primary key. The other 96 bits are random, and the
// full code is returned exactly once. It never appears in a URL or database.
export async function invite(id: string, minutes: number) {
  const code = Buffer.concat([Buffer.from(id, 'hex'), randomBytes(12)]).toString('base64url');
  const pair: Pair = {
    state: 'invite', minutes, id: new Types.ObjectId().toHexString(),
    expiresAt: new Date(Date.now() + 10 * 60_000), digest: digest(code),
  };
  const result = await User.updateOne({
    ...owner(id), ...free(), username: { $type: 'string', $ne: '' },
  }, { $set: { 'wellbeing.pair': pair } }, { runValidators: true });
  if (!result.matchedCount) throw changed();
  return { ...await readSettings(id), code };
}

async function lookup(id: string, code: string, session: ClientSession | null = null) {
  const from = Buffer.from(code, 'base64url').subarray(0, 12).toString('hex');
  if (from === id) throw unavailable();
  const user = await User.findOne({
    ...eligible(from, id), 'wellbeing.pair.state': 'invite', 'wellbeing.pair.digest': digest(code),
    'wellbeing.pair.expiresAt': { $gt: new Date() },
  }).select('wellbeing username').session(session).lean();
  if (!user?.username || !user.wellbeing?.pair ||
      !await User.exists({ ...eligible(id, from), ...free(), username: { $type: 'string', $ne: '' } }).session(session)) {
    throw unavailable();
  }
  return { from, username: user.username, pair: user.wellbeing.pair };
}

export async function preview(id: string, code: string) {
  const { username, pair } = await lookup(id, code);
  return { username, minutes: pair.minutes, expiresAt: pair.expiresAt };
}

export async function requestPair(id: string, code: string, username: string) {
  await User.db.transaction(async session => {
    const { from, username: name, pair } = await lookup(id, code, session);
    if (name !== username) throw changed();
    // Rotate the identifier too. A stale cancel from the previous invite
    // cannot accept or remove the new request accidentally.
    const shared = { id: new Types.ObjectId().toHexString(), minutes: pair.minutes, expiresAt: pair.expiresAt };
    const invited = await User.updateOne({
      ...eligible(from, id), 'wellbeing.pair.digest': digest(code), 'wellbeing.pair.expiresAt': { $gt: new Date() },
    }, { $set: { 'wellbeing.pair': { ...shared, peer: id, state: 'request' } } }, { session });
    const joined = await User.updateOne({ ...eligible(id, from), ...free() },
      { $set: { 'wellbeing.pair': { ...shared, peer: from, state: 'waiting' } } }, { session });
    if (!invited.matchedCount || !joined.matchedCount) throw changed();
  });
  return readSettings(id);
}

export async function accept(id: string, requestId: string, username: string) {
  await User.db.transaction(async session => {
    const request = {
      'wellbeing.pair.id': requestId, 'wellbeing.pair.expiresAt': { $gt: new Date() },
    };
    const user = await User.findOne({ ...owner(id), ...request, 'wellbeing.pair.state': 'request' })
      .select('wellbeing').session(session).lean();
    if (!user?.wellbeing?.pair?.peer) throw changed();
    const peer = String(user.wellbeing.pair.peer);
    const update = { $set: { 'wellbeing.pair.state': 'paired' }, $unset: { 'wellbeing.pair.expiresAt': 1 } };
    const accepted = await User.updateOne({ ...eligible(id, peer), ...request }, update, { session });
    const joined = await User.updateOne({
      ...eligible(peer, id), ...request, username, 'wellbeing.pair.peer': id, 'wellbeing.pair.state': 'waiting',
    }, update, { session });
    if (!accepted.matchedCount || !joined.matchedCount) throw changed();
  });
  return readSettings(id);
}

// The pair id is required so an old retry cannot disconnect a newer pairing.
export async function detach(id: string, requestId?: string, blockedId?: string) {
  await User.db.transaction(async session => {
    const user = await User.findById(id).select('wellbeing').session(session).lean();
    const pair = user?.wellbeing?.pair;
    if (requestId && pair?.id !== requestId) throw changed();
    if (!pair || blockedId && String(pair.peer) !== blockedId.toLowerCase()) return;
    const members = pair.peer ? [id, String(pair.peer)] : [id];
    await User.updateMany({ _id: { $in: members }, 'wellbeing.pair.id': pair.id },
      { $unset: { 'wellbeing.pair': 1 } }, { session });
  });
}
