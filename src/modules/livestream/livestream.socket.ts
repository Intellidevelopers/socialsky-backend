import { Server, Socket } from 'socket.io';
import logger from '../../shared/logger';
import { livestreamService } from './livestream.service';
import { recordSocketEvent } from '../../shared/metrics/socket.metrics';

type Ack = (payload: { status: 'success' | 'error'; data?: any; message?: string }) => void;

const respond = async (ack: Ack | undefined, action: () => Promise<any>) => {
  try {
    const data = await action();
    ack?.({ status: 'success', data });
  } catch (error: any) {
    logger.error('Live socket event failed:', error);
    ack?.({ status: 'error', message: error?.message || 'Live event failed' });
  }
};

export const registerLivestreamSocket = (io: Server, socket: Socket) => {
  const userId = (socket as any).userId as string;

  socket.on('live:join', (payload: { streamId: string }, ack?: Ack) => {
    recordSocketEvent('live:join');
    respond(ack, async () => {
      socket.join(`live:${payload.streamId}`);
      const result = await livestreamService.joinLive(payload.streamId, userId);
      io.to(`live:${payload.streamId}`).emit('live:user-joined', { streamId: payload.streamId, userId });
      return result;
    });
  });

  socket.on('live:leave', (payload: { streamId: string }, ack?: Ack) => {
    recordSocketEvent('live:leave');
    respond(ack, async () => {
      const result = await livestreamService.leaveLive(payload.streamId, userId);
      socket.leave(`live:${payload.streamId}`);
      io.to(`live:${payload.streamId}`).emit('live:user-left', { streamId: payload.streamId, userId });
      return result;
    });
  });

  socket.on('live:comment', (payload: { streamId: string; message: string }, ack?: Ack) => {
    recordSocketEvent('live:comment');
    respond(ack, () => livestreamService.sendComment(payload.streamId, userId, payload.message));
  });

  socket.on('live:like', (payload: { streamId: string; count?: number }, ack?: Ack) => {
    recordSocketEvent('live:like');
    respond(ack, () => livestreamService.likeLive(payload.streamId, userId, payload.count));
  });

  socket.on('live:gift', (payload: { streamId: string; giftId: string; quantity?: number }, ack?: Ack) => {
    recordSocketEvent('live:gift');
    respond(ack, () => livestreamService.sendGift(payload.streamId, userId, payload.giftId, payload.quantity));
  });

  socket.on('disconnecting', () => {
    socket.rooms.forEach((room) => {
      if (!room.startsWith('live:') || room === socket.id) return;
      const streamId = room.replace('live:', '');
      livestreamService.leaveLive(streamId, userId).catch((error) => logger.error('Live socket cleanup failed:', error));
    });
  });
};
