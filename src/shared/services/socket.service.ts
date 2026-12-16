import { env } from '../../config/env';
import { AppError } from '../errors/app-error';
import { Server, Socket } from 'socket.io';

export const MAX_SOCKET_BATCH = 64;

// For these events the optional stream is the only sender, including on
// the node that wrote the change. Typing stays ephemeral and local.
const committed = new Set([
  'notification', 'post:video-processing', 'new_message', 'message_deleted',
  'message_deleted_for_me', 'message_edited', 'message_reacted', 'message_seen', 'messages_seen',
]);

// Socket.IO treats a server disconnect or a rejected handshake as permanent.
// A session-store outage must fail closed but permit normal transport backoff.
export function sessionUnavailable(error: unknown) {
  return error instanceof AppError && error.code === 'SESSION_UNAVAILABLE';
}

export function denySocket(socket: Socket, error: unknown) {
  if (sessionUnavailable(error)) socket.conn.close();
  else socket.disconnect(true);
}

export class SocketService {
  private static instance: Server;

  static setIO(io: Server) {
    this.instance = io;
  }

  static disconnectUser(userId: string) {
    this.instance?.in(userId).disconnectSockets(true);
  }

  static disconnectSession(sid: string) {
    this.instance?.in('session:' + sid).disconnectSockets(true);
  }

  static getIO(): Server {
    if (!this.instance) {
      throw new Error('Socket.io not initialized');
    }
    return this.instance;
  }

  static async emitToUser(userId: string, event: string, data: any) {
    if (env.SOCKET.COMMITTED_RELAY && committed.has(event)) return;
    return this.deliver(this.instance, userId, event, data);
  }

  static async deliver(server: Server, userId: string, event: string, data: unknown) {
    return this.deliverBatch(server, userId, event, [data]);
  }

  static async deliverBatch(server: Server, userId: string, event: string, frames: readonly unknown[]) {
    if (!frames.length) return;
    if (frames.length > MAX_SOCKET_BATCH) throw Error('Socket batch exceeds change stream page');
    // Revocation may have occurred in another API process while this socket
    // was idle. Validate before delivery and send only to the sockets checked.
    const members = server?.sockets.adapter.rooms.get(userId);
    if (!members?.size) return;
    await Promise.all([...members].map(async socketId => {
      const socket = server.sockets.sockets.get(socketId);
      if (!socket) return;
      try {
        const current = await socket.data.checkSession();
        if (current.id !== userId || !socket.connected || !socket.rooms.has(userId)) return;
        // The frames belong to the same account and authorization snapshot.
        // Preserve legacy wire names and shapes with no await between frames.
        for (const frame of frames) socket.emit(event, frame);
      } catch (error) {
        denySocket(socket, error);
      }
    }));
  }

  static emitToAll(event: string, data: any) {
    if (this.instance) {
      this.instance.emit(event, data);
    }
  }
}
