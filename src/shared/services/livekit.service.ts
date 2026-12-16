import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import { AppError, AuthenticationError } from '../errors/app-error';

export const LIVE_TICKET_SECONDS = 90;
export const PILOT_VIEWERS = 25;
type TokenOptions = {
  identity: string; name?: string; roomName: string; ttlSeconds?: number; metadata?: Record<string, unknown>;
};
type Room = { sid?: string; name?: string };
type Participant = { identity?: string; state?: string | number };
const unavailable = () => new AppError({
  code: 'LIVE_UNAVAILABLE', message: 'Media provider unavailable', statusCode: 503, expose: true,
});

export class LiveKitService {
  constructor(private readonly config = env.LIVEKIT, private readonly send: typeof fetch = fetch) {}

  get serverUrl() {
    const { URL: url, API_KEY, API_SECRET } = this.config;
    if (!API_KEY || !API_SECRET || !URL.canParse(url)) throw unavailable();
    const parsed = new URL(url);
    if (!['https:', 'wss:'].includes(parsed.protocol) || parsed.username || parsed.password ||
        parsed.search || parsed.hash || parsed.pathname !== '/') throw unavailable();
    return 'wss://' + parsed.host;
  }

  async createRoom(roomName: string, metadata?: Record<string, unknown>) {
    const room = await this.request<Room>('RoomService/CreateRoom', {
      name: roomName, emptyTimeout: 120, departureTimeout: 90, maxParticipants: PILOT_VIEWERS + 1,
      metadata: metadata ? JSON.stringify(metadata) : undefined,
    }, { roomCreate: true });
    if (!room?.sid || room.name !== roomName) throw unavailable();
    return { roomName, roomId: room.sid };
  }

  async deleteRoom(room: string) {
    await this.request('RoomService/DeleteRoom', { room }, { roomCreate: true }, true);
  }

  async removeParticipant(room: string, identity: string) {
    await this.request('RoomService/RemoveParticipant', { room, identity, revokeTokenTs: Math.floor(Date.now() / 1000) }, { room, roomAdmin: true }, true);
  }

  async participants(room: string) {
    const result = await this.request<{ participants?: Participant[] }>(
      'RoomService/ListParticipants', { room }, { room, roomAdmin: true }, true,
    );
    if (!result) return null;
    const participants = result.participants ?? [];
    if (!Array.isArray(participants) || participants.length > PILOT_VIEWERS + 1) throw unavailable();
    return new Set(participants.flatMap(row =>
      (row.state === 'ACTIVE' || row.state === 2) && row.identity ? [row.identity] : []));
  }

  generateHostToken(options: TokenOptions): string {
    return this.ticket(options, true);
  }

  generateViewerToken(options: TokenOptions): string {
    return this.ticket(options, false);
  }

  private ticket(options: TokenOptions, host: boolean) {
    const { identity, roomName, name, metadata } = options;
    if (!roomName || !identity) throw unavailable();
    return this.sign({
      sub: identity, name: name || identity, metadata: metadata ? JSON.stringify(metadata) : undefined,
      video: {
        room: roomName, roomJoin: true, roomAdmin: false, roomCreate: false,
        canSubscribe: true, canPublish: host, canPublishData: false, canUpdateOwnMetadata: false,
        ...(host && { canPublishSources: ['camera', 'microphone'] }),
      },
    }, Math.min(LIVE_TICKET_SECONDS, options.ttlSeconds ?? LIVE_TICKET_SECONDS));
  }

  private sign(payload: object, expiresIn: number) {
    if (!this.serverUrl || !Number.isSafeInteger(expiresIn) || expiresIn <= 0) throw unavailable();
    return jwt.sign(payload, this.config.API_SECRET, {
      algorithm: 'HS256', issuer: this.config.API_KEY, expiresIn, jwtid: crypto.randomUUID(),
    });
  }

  verifyEvent(raw: Buffer, token?: string) {
    if (!token || !Buffer.isBuffer(raw)) throw new AuthenticationError();
    try {
      const claims = jwt.verify(token, this.config.API_SECRET, {
        algorithms: ['HS256'], issuer: this.config.API_KEY,
      });
      if (typeof claims === 'string' || !claims.exp ||
          claims.sha256 !== crypto.createHash('sha256').update(raw).digest('base64')) throw new Error();
      return JSON.parse(raw.toString()) as {
        event: string; room?: Room; participant?: Participant;
      };
    } catch {
      throw new AuthenticationError();
    }
  }

  // Recording is never requested by the closed pilot.
  async startRecording(roomName: string): Promise<{ egressId?: string }> {
    const result = await this.request<{ egressId: string }>('Egress/StartRoomCompositeEgress', {
      roomName, layout: 'speaker',
    }, { roomRecord: true });
    if (!result?.egressId) throw unavailable();
    return result;
  }

  async stopRecording(egressId: string) {
    if (egressId) await this.request('Egress/StopEgress', { egressId }, { roomRecord: true });
  }

  private async request<T>(method: string, payload: object, video: object, allowMissing = false): Promise<T | undefined> {
    const token = this.sign({ video }, 30);
    try {
      const response = await this.send('https://' + new URL(this.serverUrl).host + '/twirp/livekit.' + method, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000), body: JSON.stringify(payload),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      });
      // A provider's explicit missing entity is distinct from an HTTP proxy's 404.
      const result = await response.json() as T & { code?: string };
      if (allowMissing && response.status === 404 && result?.code === 'not_found') return;
      if (!response.ok || !result || typeof result !== 'object' || Array.isArray(result)) throw unavailable();
      return result;
    } catch {
      // Never log or surface credentials, participant metadata or provider bodies.
      throw unavailable();
    }
  }
}

export const liveKitService = new LiveKitService();
