import { startCommittedRelay } from '../shared/services/committed-relay';
import { hashToken } from '../shared/services/token-blacklist.service';
import { hasConsent } from '../modules/chat/message-requests';
import { Server } from 'socket.io';
import http from 'http';
import { Chat } from '../modules/chat/chat.schema';
import { verifySession } from '../shared/middleware/auth.middleware';
import { canMessage } from '../shared/services/audience.service';
import { env } from './env';
import logger from '../shared/logger';
import { denySocket, sessionUnavailable, SocketService } from '../shared/services/socket.service';
import { chatService } from '../modules/chat/chat.service';
import {
  recordSocketAuthFailure,
  recordSocketConnection,
  recordSocketDisconnect,
  recordSocketEvent,
  setSocketAdapterMetrics,
} from '../shared/metrics/socket.metrics';

export let io: Server;
let relay: Awaited<ReturnType<typeof startCommittedRelay>> | undefined;

export const initSocket = async (server: http.Server) => {
  io = new Server(server, {
    allowRequest: (_request, done) => done(null, !env.SOCKET.COMMITTED_RELAY || relay?.available() === true),
    cors: {
      origin: env.SOCKET.CORS_ORIGIN,
      methods: ['GET', 'POST'],
    },
  });

  if (env.SOCKET.COMMITTED_RELAY) {
    relay = await startCommittedRelay(io);
  } else {
    setSocketAdapterMetrics('memory');
  }

  SocketService.setIO(io);

  io.use(async (socket, next) => {
    const token = socket.handshake.auth.token || socket.handshake.headers.authorization?.split(' ')[1];
    try {
      if (typeof token !== 'string') throw new Error();
      const session = await verifySession(token);
      socket.data.session = session;
      if (env.SOCKET.COMMITTED_RELAY) socket.data.tokenRoom = 'token:' + hashToken(token);
      socket.data.checkSession = () => verifySession(token);
      socket.use((_event, proceed) => {
        verifySession(token).then(() => proceed(), error => {
          recordSocketAuthFailure();
          denySocket(socket, error);
        });
      });
      next();
    } catch (error) {
      if (sessionUnavailable(error)) { socket.conn.close(); return; }
      recordSocketAuthFailure();
      next(new Error('Authentication failed'));
    }
  });

  io.on('connection', (socket) => {
    // The stream may have gone down during asynchronous authentication.
    if (env.SOCKET.COMMITTED_RELAY && !relay?.available()) {
      socket.conn.close();
      return;
    }
    const { id: userId, sid, exp } = socket.data.session;
    recordSocketConnection();
    socket.join([userId, 'session:' + sid]);
    if (socket.data.tokenRoom) socket.join(socket.data.tokenRoom);
    const expiry = setTimeout(() => socket.disconnect(true), Math.min(exp * 1000 - Date.now(), 2147483647));
    expiry.unref();
    chatService.setUserOnline(userId, socket.id);

    for (const event of ['typing', 'stop_typing']) {
      socket.on(event, async (data) => {
        const { recipientId, chatId } = data || {};
        if (typeof recipientId !== 'string' || typeof chatId !== 'string' ||
            !/^[0-9a-f]{24}$/.test(chatId) || !/^[0-9a-f]{24}$/.test(recipientId) || recipientId === userId) return;
        recordSocketEvent(event);
        try {
          const member = await Chat.findOne({ _id: chatId, participants: { $all: [userId, recipientId], $size: 2 },
            isDeleted: false, deletedFor: { $nin: [userId, recipientId] } }).select('requestState lastMessage').lean();
          if (member && await hasConsent(member) && await canMessage(userId, recipientId)) {
            SocketService.emitToUser(recipientId, 'user_' + event, { chatId, userId });
          }
        } catch {
          logger.warn('Unable to check conversation access');
        }
      });
    }

    socket.on('mark_seen', async (data: { messageId?: string; chatId?: string }) => {
      recordSocketEvent('mark_seen');
      try {
        if (data.messageId) {
          await chatService.markMessageAsSeen(data.messageId, userId);
        } else if (data.chatId) {
          // If only chatId is provided, mark all messages in that chat as read
          // This is already handled by getMessages API, but we can expose it here too
          await chatService.getMessages(data.chatId, userId, { page: 1, limit: 1 });
        }
      } catch (error) {
        logger.error('Error marking message as seen:', error);
      }
    });

    socket.on('disconnect', () => {
      clearTimeout(expiry);
      recordSocketDisconnect();
      logger.info(`Client disconnected: ${socket.id}`);
      if (!io.sockets.adapter.rooms.get(userId)?.size) {
        chatService.setUserOffline(userId);
      }
    });
  });

  return io;
};

export const closeSocketAdapter = async () => {
  await relay?.close();
  relay = undefined;
};
