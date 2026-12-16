import { raw, Request, RequestHandler, Router } from 'express';
import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { env } from '../../config/env';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { rateLimit } from '../../shared/middleware/rate-limit.middleware';
import { AppError, AuthorizationError, NotFoundError, ValidationError } from '../../shared/errors/app-error';
import { TokenBlacklistService, hashToken } from '../../shared/services/token-blacklist.service';
import { LiveKitService, LIVE_TICKET_SECONDS, PILOT_VIEWERS } from '../../shared/services/livekit.service';
import { visibleAuthorIds } from '../../shared/services/audience.service';
import { User } from '../auth/auth.schema';
import { Follow } from '../follow/follow.schema';
import { LiveAnalytics } from '../live-analytics/live-analytics.schema';
import { LiveComment } from '../live-chat/live-chat.schema';
import { LiveModeration } from '../live-moderation/live-moderation.schema';
import { LiveStream } from './livestream.schema';
import type { ILiveStream } from './livestream.interface';

type Pilot = { hostId: string; viewerIds: string[]; media: LiveKitService };
type Stream = ILiveStream & { pilot: NonNullable<ILiveStream['pilot']> };
const valid = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);
const missing = () => new NotFoundError('Broadcast unavailable');
const retry = () => new AppError({ code: 'LIVE_RETRY', statusCode: 503, message: 'Retry this operation', expose: true });
const active = { status: 'live' as const, 'pilot.closingAt': null };
const seconds = (row: Stream, now = new Date()) => row.status === 'ended' ? row.duration :
  Math.max(0, Math.floor((now.getTime() - (row.startedAt ?? now).getTime()) / 1000));
const text = (value: unknown, min: number, max: number) => {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) throw new ValidationError();
  return value.trim();
};

// The pilot is intentionally absent from the production app, legacy socket
// handlers, discovery, recording, notification, gift and wallet paths.
export async function createLivePilot({ hostId, viewerIds, media }: Pilot) {
  const invited = new Set(viewerIds);
  if (!['test', 'development'].includes(env.NODE_ENV) || !valid(hostId) || invited.has(hostId) ||
      !invited.size || invited.size > PILOT_VIEWERS || ![...invited].every(valid)) throw new AuthorizationError();
  const serverUrl = media.serverUrl;
  const indexes = await LiveStream.collection.indexes();
  if (!indexes.some(i => i.unique && i.sparse && i.key['pilot.openHost'] === 1 && Object.keys(i.key).length === 1)) {
    throw new Error('Missing unique pilot host index');
  }
  const router = Router();
  const get = async (id: string) => {
    if (!valid(id)) throw new ValidationError('Invalid broadcast');
    const row = await LiveStream.findOne({ _id: id, host: hostId, 'pilot.granted': { $exists: true } }).select('+pilot.sessions');
    if (!row?.pilot || row.roomName !== 'pilot-' + id) throw missing();
    return row as Stream;
  };
  const requireHost = (actor: string) => {
    if (actor !== hostId) throw new AuthorizationError();
  };
  const requireAccess = async (row: Stream, actor: string, joining = false) => {
    if (actor === hostId) return;
    if (!invited.has(actor) || row.pilot.banned.includes(actor) || (!joining && !row.pilot.granted.includes(actor)) ||
        !(await visibleAuthorIds(actor, [hostId])).has(hostId) ||
        !await User.exists({ _id: actor, 'wellbeing.liveViewing': { $ne: false } })) throw missing();
  };

  // Room identities outlive the HTTP request. Revalidate the device, token
  // and account in two bounded reads, even when all 25 viewers are present.
  async function activeSessions(row: Stream, members: string[]) {
    const clauses = [];
    const hashes = [];
    for (const actor of members) {
      const grant = row.pilot.sessions?.get(actor);
      if (!grant || grant.exp * 1000 <= Date.now() || !valid(grant.sid)) continue;
      hashes.push(grant.hash);
      clauses.push({
        _id: actor,
        ...(grant.version === 1 ? { $or: [{tokenVersion:1}, {tokenVersion:{$exists:false}}] }
          : { tokenVersion:grant.version }),
        devices: { $elemMatch: { _id: grant.sid, isActivated: true } },
      });
    }
    if (!clauses.length) return new Set<string>();
    const [accounts, revoked] = await Promise.all([
      User.distinct('_id', { deletedAt:null, suspendedAt:null, isEmailVerified:true, $or:clauses }),
      TokenBlacklistService.revokedHashes(hashes),
    ]);
    return new Set(accounts.map(String).filter(id => !revoked.has(row.pilot.sessions!.get(id)!.hash)));
  }

  // Only active provider participants count. Merely asking for credentials
  // does not create a view. Recheck the entire small cohort in one batch.
  async function allowedViewers(row: Stream, members: string[]) {
    const ids = members.filter(id => invited.has(id) && row.pilot.granted.includes(id) && !row.pilot.banned.includes(id));
    if (!ids.length) return [];
    const host = await User.findOne({ _id: hostId, deletedAt: null, suspendedAt: null, isEmailVerified: true })
      .select('blockedUsers privacy.privateAccount').lean();
    if (!host) return [];
    const allowed = host.privacy?.privateAccount
      ? await Follow.distinct('follower', { following: hostId, follower: { $in: ids } }) : ids;
    return (await User.distinct('_id', { _id: { $in: allowed, $nin: host.blockedUsers || [] },
      deletedAt: null, suspendedAt: null, isEmailVerified: true, blockedUsers: { $ne: new Types.ObjectId(hostId) },
      'wellbeing.liveViewing': { $ne: false },
    })).map(String);
  }

  // All end paths share a transactional final snapshot. The same room can
  // never be readmitted after its closing barrier has been written.
  async function finish(id: string) {
    await LiveStream.db.transaction(async session => {
      const row = await LiveStream.findOne({ _id: id, host: hostId, status: 'live', 'pilot.openHost': hostId }).session(session);
      if (!row?.pilot) return;
      const endedAt = new Date();
      const duration = seconds(row as Stream, endedAt);
      await LiveStream.updateOne({ _id: row._id }, {
        $set: { endedAt, duration, viewerCount: 0, status: 'ended' }, $unset: { 'pilot.openHost': 1, 'pilot.sessions': 1 },
      }, { session });
      await LiveAnalytics.updateOne({ stream: row._id }, { $set: {
        host: row.host, startedAt: row.startedAt, endedAt, duration, totalComments: row.totalComments,
        viewerCount: 0, uniqueViewers: row.pilot.seen.length, peakViewers: row.peakViewerCount,
      } }, { upsert: true, session });
    });
    return get(id);
  }

  async function reconcile(row: Stream, finalSample = false) {
    const participants = await media.participants(row.roomName);
    if (!participants) return finish(String(row._id));
    const others = [...participants].filter(id => id !== hostId);
    const active = await activeSessions(row, [hostId, ...others]);
    if (!finalSample && !active.has(hostId)) return close(row, undefined, true);
    const allowed = await allowedViewers(row, others.filter(id => active.has(id)));
    await Promise.all(others.filter(id => !allowed.includes(id)).map(id => media.removeParticipant(row.roomName, id)));
    const hostMissingAt = participants.has(hostId) ? null : row.pilot.hostMissingAt ?? new Date();
    const result = await LiveStream.findOneAndUpdate({
      _id: row._id, status: 'live', 'pilot.banned': { $nin: allowed },
    }, {
      $set: { viewerCount: allowed.length, 'pilot.hostMissingAt': hostMissingAt }, $max: { peakViewerCount: allowed.length },
      $addToSet: { 'pilot.seen': { $each: allowed } },
    }, { returnDocument: 'after' });
    if (!result) throw retry();
    return result as Stream;
  }

  async function close(row: Stream, absentSince?: Date, revoked = false): Promise<Stream> {
    const id = String(row._id);
    if (!row.pilot.closingAt) {
      const reserved = await LiveStream.updateOne({
        _id: id, ...active,
        ...(revoked && { ['pilot.sessions.' + hostId + '.hash']: row.pilot.sessions?.get(hostId)?.hash ?? null }),
        ...(absentSince && { 'pilot.hostMissingAt': absentSince }),
      }, { $set: { 'pilot.closingAt': new Date() } });
      if (!reserved.modifiedCount) throw retry();
    }
    // A failed final viewer sample cannot keep an unwanted room open.
    try { if (!revoked) await reconcile(row, true); }
    finally { await media.deleteRoom(row.roomName); }
    return finish(id);
  }

  async function snapshot(row: Stream, actor: string) {
    await requireAccess(row, actor);
    const comments = row.status === 'ended' ? [] : await LiveComment.find({
      stream: row._id, isDeleted: false, user: { $nin: row.pilot.banned },
    }).sort({ createdAt: -1, _id: -1 }).limit(25).select('user message').lean();
    const visible = await visibleAuthorIds(actor, comments.map(c => String(c.user)));
    return {
      streamId: String(row._id), title: row.title, status: row.status, viewerCount: row.viewerCount,
      peakViewerCount: row.peakViewerCount, uniqueViewers: row.pilot.seen.length,
      durationSeconds: seconds(row), muted: row.pilot.muted.includes(actor),
      comments: comments.reverse().filter(c => visible.has(String(c.user)))
        .map(c => ({ id: String(c._id), userId: String(c.user), message: c.message })),
    };
  }

  async function ticket(row: Stream, actor: string, req: Request) {
    await requireAccess(row, actor, true);
    if (row.status !== 'live' || row.pilot.closingAt) throw missing();
    const host = actor === hostId;
    if (!host && !(await activeSessions(row, [hostId])).has(hostId)) throw missing();
    const auth = req as Request & { token: string; user: { sid:string; tokenVersion:number; exp:number } };
    const { sid, tokenVersion: version, exp } = auth.user;
    const grant = { sid, version, exp, hash: hashToken(auth.token) };
    const expiresIn = Math.min(LIVE_TICKET_SECONDS, exp - Math.floor(Date.now()/1000));
    if (expiresIn <= 0) throw missing();
    const args = { identity: actor, roomName: row.roomName, ttlSeconds: expiresIn };
    const token = host ? media.generateHostToken(args) : media.generateViewerToken(args);
    // Sign before the conditional write. A simultaneous ban/end either wins
    // this write or revokes the earlier token via the provider.
    const admitted = await LiveStream.updateOne({
      _id: row._id, ...active, 'pilot.banned': { $ne: actor },
    }, {
      $set: { ['pilot.sessions.' + actor]: grant },
      ...(!host && { $addToSet: { 'pilot.granted': actor } }),
    });
    if (!admitted.matchedCount) throw missing();
    return { hostId, streamId: String(row._id), roomName: row.roomName, serverUrl,
      transportHost: new URL(serverUrl).host, token, role: host ? 'host' : 'viewer', expiresIn };
  }

  // A signed media-connection event accounts for a short visit between polls.
  // Persisted set membership deduplicates webhook retries and session changes.
  router.post('/events', raw({ type: 'application/webhook+json', limit: '64kb' }), async (req, res) => {
    const event = media.verifyEvent(req.body, req.get('Authorization'));
    const id = event?.room?.name?.match(/^pilot-([a-f0-9]{24})$/)?.[1];
    if (id && event.room?.sid) {
      const row = await LiveStream.findOne({ _id: id, host: hostId, roomName: event.room.name,
        liveKitRoomId: event.room.sid, 'pilot.granted': { $exists: true } }).select('+pilot.sessions');
      if (row?.pilot && event.event === 'room_finished') await finish(id);
      if (row?.pilot && event.event === 'participant_joined') {
        const viewer = event.participant?.identity;
        if (viewer && row.status === 'live') {
          const active = await activeSessions(row as Stream, [hostId, viewer]);
          if (!active.has(hostId)) {
            await close(row as Stream, undefined, true);
            res.sendStatus(204);
            return;
          }
          if (!active.has(viewer)) {
            await media.removeParticipant(row.roomName, viewer);
            res.sendStatus(204);
            return;
          }
        }
        if (viewer && viewer !== hostId) {
          if (!(await allowedViewers(row as Stream, [viewer])).length) {
            if (row.status === 'live') await media.removeParticipant(row.roomName, viewer);
          } else {
            await LiveStream.db.transaction(async session => {
              const fresh = await LiveStream.findOneAndUpdate({
                _id: id, 'pilot.banned': { $ne: viewer }, 'pilot.seen': { $ne: viewer },
              }, { $addToSet: { 'pilot.seen': viewer }, $max: { peakViewerCount: 1 } },
              { session, returnDocument: 'after' });
              if (fresh?.pilot && fresh.status === 'ended') {
                await LiveAnalytics.updateOne({ stream: fresh._id }, {
                  $set: { uniqueViewers: fresh.pilot.seen.length, peakViewers: fresh.peakViewerCount },
                }, { session });
              }
            });
          }
        }
      }
    }
    res.sendStatus(204);
  });

  router.use(authenticate);
  const handle = (action: (actor: string, req: Request) => Promise<unknown>): RequestHandler =>
    async (req, res) => {
      const { id } = (req as Request & { user: { id: string } }).user;
      if (id !== hostId && !invited.has(id)) throw missing();
      const data = await action(id, req);
      res.set('Cache-Control', 'private,no-store').json({ success: true, data });
    };

  router.post('/start', rateLimit('pilot-start', 10, 60), handle(async (actor, req) => {
    requireHost(actor);
    const title = text(req.body?.title, 3, 120);
    const id = new Types.ObjectId();
    // The sparse unique key also serializes starts handled on other nodes.
    const row = await LiveStream.findOneAndUpdate({ 'pilot.openHost': hostId }, {
      $setOnInsert: {
        _id: id, host: hostId, title, status: 'scheduled', isRecorded: false, roomName: 'pilot-' + id,
        streamKey: randomUUID(), 'pilot.granted': [], 'pilot.seen': [], 'pilot.banned': [], 'pilot.muted': [],
      },
    }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: false });
    if (!row?.pilot || row.pilot.closingAt) throw retry();
    if (row.status === 'scheduled') {
      const { roomId } = await media.createRoom(row.roomName);
      await LiveStream.updateOne({ _id: row._id, status: 'scheduled' }, {
        $set: { liveKitRoomId: roomId, status: 'live', startedAt: new Date(), totalComments: 0,
          viewerCount: 0, peakViewerCount: 0 },
      });
    }
    return ticket(await get(String(row._id)), actor, req);
  }));

  router.post('/:id/join', rateLimit('pilot-join', 20, 60), handle(async (actor, req) => {
    return ticket(await get(String(req.params.id)), actor, req);
  }));

  router.post('/:id/sync', rateLimit('pilot-sync', 20, 60), handle(async (actor, req) => {
    let row = await get(String(req.params.id));
    await requireAccess(row, actor);
    if (row.status === 'scheduled') throw missing();
    if (row.status === 'live') {
      row = row.pilot.closingAt ? await close(row) : await reconcile(row);
      const missingSince = row.pilot.hostMissingAt;
      if (row.status === 'live' && missingSince && Date.now() - missingSince.getTime() >= 90_000) {
        row = await close(row, missingSince);
      }
    }
    return snapshot(row, actor);
  }));

  router.post('/:id/comments', rateLimit('pilot-chat', 15, 60), handle(async (actor, req) => {
    const message = text(req.body?.message, 1, 300);
    const row = await get(String(req.params.id));
    await requireAccess(row, actor);
    if (row.status !== 'live' || row.pilot.closingAt || row.pilot.muted.includes(actor) ||
        !(await media.participants(row.roomName))?.has(actor)) throw new AuthorizationError();
    return LiveStream.db.transaction(async session => {
      const state = await LiveStream.updateOne({ _id: row._id, ...active,
        'pilot.muted': { $ne: actor }, 'pilot.banned': { $ne: actor },
      }, { $inc: { totalComments: 1 } }, { session });
      if (!state.matchedCount) throw new AuthorizationError();
      const [comment] = await LiveComment.create([{ stream: row._id, user: new Types.ObjectId(actor), message }], { session });
      return { id: String(comment._id), userId: actor, message };
    });
  }));

  router.post('/:id/moderation', rateLimit('pilot-moderate', 60, 60), handle(async (actor, req) => {
    requireHost(actor);
    const { userId, action } = req.body ?? {};
    if (!valid(userId) || userId === hostId || !invited.has(userId) || !['mute', 'unmute', 'ban'].includes(action)) {
      throw new ValidationError();
    }
    const row = await get(String(req.params.id));
    const targetUser = new Types.ObjectId(userId);
    await LiveStream.db.transaction(async session => {
      const state = await LiveStream.updateOne({ _id: row._id, ...active, 'pilot.granted': userId },
        action === 'unmute' ? { $pull: { 'pilot.muted': userId } }
          : { $addToSet: { [action === 'ban' ? 'pilot.banned' : 'pilot.muted']: userId } }, { session });
      if (!state.matchedCount) throw missing();
      const filter = { stream: row._id, targetUser, action: action === 'ban' ? 'ban' as const : 'mute' as const };
      await LiveModeration.updateOne(filter, {
        $set: { isActive: action !== 'unmute', host: row.host, moderator: row.host },
      }, { upsert: true, session });
    });
    // Persist denial first. An unavailable transport returns 503 so the host
    // can retry eviction, while the API already refuses tokens and comments.
    if (action === 'ban') await media.removeParticipant(row.roomName, userId);
    return { userId, action };
  }));

  router.post('/:id/leave', rateLimit('pilot-leave', 20, 60), handle(async (actor, req) => {
    const row = await get(String(req.params.id));
    if (actor === hostId || !row.pilot.granted.includes(actor)) throw missing();
    if (row.status === 'live') {
      await LiveStream.updateOne({ _id: row._id }, { $unset: { ['pilot.sessions.' + actor]: 1 } });
      await media.removeParticipant(row.roomName, actor);
    }
    return { left: true };
  }));

  router.post('/:id/end', rateLimit('pilot-end', 10, 60), handle(async (actor, req) => {
    requireHost(actor);
    const id = String(req.params.id);
    const row = await get(id);
    if (row.status === 'scheduled') throw missing();
    return snapshot(row.status === 'live' ? await close(row) : row, actor);
  }));

  return router;
}
