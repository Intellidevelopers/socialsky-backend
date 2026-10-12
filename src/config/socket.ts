import { Server } from 'socket.io';
import http from 'http';
import jwt from 'jsonwebtoken';
import { env } from './env';
import logger from '../shared/logger';
import { SocketService } from '../shared/services/socket.service';
import { chatService } from '../modules/chat/chat.service';
import { registerLivestreamSocket } from '../modules/livestream/livestream.socket';
import {
  recordSocketAuthFailure,
  recordSocketConnection,
  recordSocketDisconnect,
  recordSocketEvent,
  setSocketAdapterMetrics,
} from '../shared/metrics/socket.metrics';

export let io: Server;

export const initSocket = async (server: http.Server) => {
  io = new Server(server, {
    cors: {
      origin: env.SOCKET.CORS_ORIGIN,
      methods: ['GET', 'POST'],
    },
  });

  setSocketAdapterMetrics('memory');
  logger.info('Socket.IO in-memory adapter enabled');

  SocketService.setIO(io);

  // Socket authentication middleware
  io.use((socket, next) => {
    const token = socket.handshake.auth.token || socket.handshake.headers.authorization?.split(' ')[1];
    
    if (!token) {
      recordSocketAuthFailure();
      return next(new Error('Authentication error: No token provided'));
    }

    try {
      const decoded = jwt.verify(token, env.JWT.SECRET) as { id: string };
      (socket as any).userId = decoded.id;
      next();
    } catch (err) {
      recordSocketAuthFailure();
      return next(new Error('Authentication error: Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    const userId = (socket as any).userId;
    recordSocketConnection();
    logger.info(`Client connected: ${socket.id} (User: ${userId})`);

    // Join a room named after the userId to receive private messages/notifications
    if (userId) {
      socket.join(userId);
      logger.info(`User ${userId} joined room ${userId}`);
      
      // Update online status
      chatService.setUserOnline(userId, socket.id);
    }

    registerLivestreamSocket(io, socket);

    // ── Chat Events ──────────────────────────────────────────────────────────

    socket.on('typing', (data: { chatId: string; recipientId: string }) => {
      recordSocketEvent('typing');
      if (data.recipientId) {
        io.to(data.recipientId).emit('user_typing', { 
          chatId: data.chatId, 
          userId 
        });
      }
    });

    socket.on('stop_typing', (data: { chatId: string; recipientId: string }) => {
      recordSocketEvent('stop_typing');
      if (data.recipientId) {
        io.to(data.recipientId).emit('user_stop_typing', { 
          chatId: data.chatId, 
          userId 
        });
      }
    });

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
      recordSocketDisconnect();
      logger.info(`Client disconnected: ${socket.id}`);
      if (userId) {
        chatService.setUserOffline(userId);
      }
    });
  });

  return io;
};

export const closeSocketAdapter = async () => {};
