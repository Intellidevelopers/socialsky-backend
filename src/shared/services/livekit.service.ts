import crypto from 'crypto';
import https from 'https';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import logger from '../logger';

type LiveKitGrant = {
  room: string;
  roomJoin?: boolean;
  roomAdmin?: boolean;
  canPublish?: boolean;
  canSubscribe?: boolean;
  canPublishData?: boolean;
};

type LiveKitTokenOptions = {
  identity: string;
  name?: string;
  roomName: string;
  ttlSeconds?: number;
  metadata?: Record<string, unknown>;
};

export class LiveKitService {
  private get configured(): boolean {
    return !!env.LIVEKIT.URL && !!env.LIVEKIT.API_KEY && !!env.LIVEKIT.API_SECRET;
  }

  async createRoom(roomName: string, metadata?: Record<string, unknown>): Promise<{ roomName: string; roomId?: string }> {
    if (!this.configured) {
      logger.info(`LiveKit not configured; using local room stub for ${roomName}`);
      return { roomName, roomId: roomName };
    }

    const result = await this.request<{ sid?: string; name?: string }>('/twirp/livekit.RoomService/CreateRoom', {
      name: roomName,
      emptyTimeout: 300,
      maxParticipants: 5000,
      metadata: metadata ? JSON.stringify(metadata) : undefined,
    });

    return { roomName: result.name || roomName, roomId: result.sid || roomName };
  }

  async deleteRoom(roomName: string): Promise<void> {
    if (!this.configured) return;
    await this.request('/twirp/livekit.RoomService/DeleteRoom', { room: roomName });
  }

  generateHostToken(options: LiveKitTokenOptions): string {
    return this.generateToken(options, {
      room: options.roomName,
      roomJoin: true,
      roomAdmin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
  }

  generateViewerToken(options: LiveKitTokenOptions): string {
    return this.generateToken(options, {
      room: options.roomName,
      roomJoin: true,
      canPublish: false,
      canSubscribe: true,
      canPublishData: true,
    });
  }

  async startRecording(roomName: string): Promise<{ egressId?: string }> {
    if (!this.configured) return {};
    return this.request<{ egressId?: string }>('/twirp/livekit.Egress/StartRoomCompositeEgress', {
      roomName,
      layout: 'speaker',
    }).catch((error) => {
      logger.error(`LiveKit recording start failed for ${roomName}:`, error);
      return {};
    });
  }

  async stopRecording(egressId: string): Promise<void> {
    if (!this.configured || !egressId) return;
    await this.request('/twirp/livekit.Egress/StopEgress', { egressId }).catch((error) => {
      logger.error(`LiveKit recording stop failed for ${egressId}:`, error);
    });
  }

  private generateToken(options: LiveKitTokenOptions, video: LiveKitGrant): string {
    if (!env.LIVEKIT.API_KEY || !env.LIVEKIT.API_SECRET) {
      throw new Error('LiveKit credentials are not configured');
    }

    const now = Math.floor(Date.now() / 1000);
    return jwt.sign(
      {
        iss: env.LIVEKIT.API_KEY,
        sub: options.identity,
        name: options.name || options.identity,
        metadata: options.metadata ? JSON.stringify(options.metadata) : undefined,
        nbf: now - 10,
        video,
      },
      env.LIVEKIT.API_SECRET,
      {
        algorithm: 'HS256',
        expiresIn: options.ttlSeconds || 3600,
        jwtid: crypto.randomUUID(),
      }
    );
  }

  private async request<T = Record<string, unknown>>(path: string, payload: Record<string, unknown>): Promise<T> {
    const baseUrl = new URL(env.LIVEKIT.URL);
    const body = JSON.stringify(payload);
    const adminToken = this.generateToken(
      { identity: 'socialsky-backend', roomName: '*' },
      { room: '*', roomAdmin: true, roomJoin: true, canPublish: true, canSubscribe: true }
    );

    return new Promise<T>((resolve, reject) => {
      const req = https.request(
        {
          hostname: baseUrl.hostname,
          port: baseUrl.port || 443,
          path,
          method: 'POST',
          headers: {
            Authorization: `Bearer ${adminToken}`,
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
          },
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => {
            data += chunk;
          });
          res.on('end', () => {
            if (res.statusCode && res.statusCode >= 400) {
              return reject(new Error(`LiveKit ${path} failed with ${res.statusCode}: ${data}`));
            }
            resolve(data ? JSON.parse(data) : ({} as T));
          });
        }
      );

      req.on('error', reject);
      req.write(body);
      req.end();
    });
  }
}

export const liveKitService = new LiveKitService();
