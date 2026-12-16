import crypto from 'crypto';
import mongoose, { Types } from 'mongoose';
import logger from '../../shared/logger';
import { liveKitService } from '../../shared/services/livekit.service';
import { SocketService } from '../../shared/services/socket.service';
import { queueService } from '../../shared/queues/queue.service';
import { followRepository } from '../follow/follow.repository';
import { notificationService } from '../notifications/notifications.service';
import { liveStreamRepository } from './livestream.repository';
import { liveChatRepository } from '../live-chat/live-chat.repository';
import { giftRepository } from '../gifts/gifts.repository';
import { walletRepository } from '../wallet/wallet.repository';
import { liveModerationRepository } from '../live-moderation/live-moderation.repository';
import { liveAnalyticsRepository } from '../live-analytics/live-analytics.repository';
import { StartLiveDto, LiveQueryDto } from './livestream.types';

const LIVE_ROOM_PREFIX = 'live:room:';
const LIVE_VIEWER_FLUSH_THROTTLE_MS = 10 * 1000;
const LIVE_LEADERBOARD_BROADCAST_THROTTLE_MS = 2 * 1000;

// In-memory fallback data structures
interface InMemoryStreamData {
  stream: any;
  viewers: Set<string>;
  participants: Map<string, string>;
  likes: number;
  gifts: Map<string, number>; // userId -> coins
  commentCooldowns: Map<string, number>; // userId -> timestamp
  egressId?: string;
}
const inMemoryStreams = new Map<string, InMemoryStreamData>();
const inMemoryActiveStreams = new Set<string>();
const inMemoryViewerFlushLocks = new Map<string, NodeJS.Timeout>();
const inMemoryLeaderboardBroadcastTimers = new Map<string, NodeJS.Timeout>();

const toObjectId = (id: string | Types.ObjectId) => new Types.ObjectId(id.toString());

export class LivestreamService {
  async startLive(hostId: string, dto: StartLiveDto) {
    const host = toObjectId(hostId);
    const existing = await liveStreamRepository.findLiveByHost(host);
    if (existing) {
      throw new Error('You already have an active live stream');
    }

    const roomName = `${LIVE_ROOM_PREFIX}${hostId}:${Date.now()}`;
    const streamKey = crypto.randomBytes(24).toString('hex');
    const room = await liveKitService.createRoom(roomName, { hostId, title: dto.title });

    const stream = await liveStreamRepository.create({
      host,
      title: dto.title,
      description: dto.description || '',
      thumbnail: dto.thumbnail || undefined,
      category: dto.category || 'General',
      isRecorded: dto.isRecorded !== false,
      roomName,
      liveKitRoomId: room.roomId,
      streamKey,
      status: 'live',
      startedAt: new Date(),
    });

    const streamId = (stream._id as Types.ObjectId).toString();
    let egressId: string | undefined;
    
    if (stream.isRecorded) {
      const egress = await liveKitService.startRecording(roomName);
      egressId = egress?.egressId;
    }
    
    // Initialize in-memory data
    inMemoryStreams.set(streamId, {
      stream: this.serializeStream(stream),
      viewers: new Set(),
      participants: new Map(),
      likes: stream.totalLikes || 0,
      gifts: new Map(),
      commentCooldowns: new Map(),
      egressId,
    });
    inMemoryActiveStreams.add(streamId);
    
    const token = liveKitService.generateHostToken({
      identity: hostId,
      roomName,
      metadata: { streamId, role: 'host' },
    });

    SocketService.emitToAll('live:start', this.serializeStream(stream));
    this.notifyFollowers(host, stream).catch((error) => logger.error('Failed to notify live followers:', error));

    return {
      stream: this.serializeStream(stream),
      token,
      liveKitUrl: process.env.LIVEKIT_URL,
    };
  }

  async getActiveLives(query: LiveQueryDto) {
    return liveStreamRepository.findActive(query);
  }

  async joinLive(streamId: string, userId: string) {
    const stream = await this.getLiveStreamOrThrow(streamId);
    await this.assertViewerAllowed(stream, userId);

    const token = liveKitService.generateViewerToken({
      identity: userId,
      roomName: stream.roomName,
      metadata: { streamId, role: 'viewer' },
    });

    let viewerCount = stream.viewerCount;
    
    // Update in-memory first
    const inMemoryData = inMemoryStreams.get(streamId);
    if (inMemoryData) {
      inMemoryData.viewers.add(userId);
      inMemoryData.participants.set(userId, new Date().toISOString());
      viewerCount = inMemoryData.viewers.size;
    }
    
    await this.scheduleViewerCountFlush(streamId);

    SocketService.getIO().to(`live:${streamId}`).emit('live:viewer-count', { streamId, viewerCount });
    return { stream: this.serializeStream(stream), token, liveKitUrl: process.env.LIVEKIT_URL, viewerCount };
  }

  async leaveLive(streamId: string, userId: string) {
    const stream = await liveStreamRepository.findById(toObjectId(streamId));
    if (!stream) return { viewerCount: 0 };

    let viewerCount = stream.viewerCount;
    
    // Update in-memory first
    const inMemoryData = inMemoryStreams.get(streamId);
    if (inMemoryData) {
      inMemoryData.viewers.delete(userId);
      viewerCount = inMemoryData.viewers.size;
    }
    
    await this.scheduleViewerCountFlush(streamId);

    SocketService.getIO().to(`live:${streamId}`).emit('live:viewer-count', { streamId, viewerCount });
    return { viewerCount };
  }

  async endLive(streamId: string, hostId: string) {
    const stream = await this.getLiveStreamOrThrow(streamId);
    if (stream.host.toString() !== hostId) {
      throw new Error('Only the host can end this live stream');
    }

    await this.persistAnalytics(streamId);

    let egressId: string | null = null;
    const inMemoryData = inMemoryStreams.get(streamId);
    if (inMemoryData?.egressId) {
      egressId = inMemoryData.egressId;
    }
    
    if (egressId) {
      await liveKitService.stopRecording(egressId);
    }

    await liveKitService.deleteRoom(stream.roomName);
    const endedAt = new Date();
    const startedAt = stream.startedAt || endedAt;
    const duration = Math.max(0, Math.round((endedAt.getTime() - new Date(startedAt).getTime()) / 1000));
    const ended = await liveStreamRepository.endStream(toObjectId(streamId), toObjectId(hostId), duration);

    // Clean up in-memory
    inMemoryActiveStreams.delete(streamId);
    inMemoryStreams.delete(streamId);
    this.clearScheduledViewerFlush(streamId);
    await queueService.enqueueLiveAnalytics(streamId, `final:${streamId}:${Date.now()}`);
    await queueService.enqueueLiveCleanup(streamId);

    SocketService.getIO().to(`live:${streamId}`).emit('live:end', {
      streamId,
      duration,
      stream: ended ? this.serializeStream(ended) : null,
    });

    return { stream: ended ? this.serializeStream(ended) : null };
  }

  async sendComment(streamId: string, userId: string, message: string) {
    const stream = await this.getLiveStreamOrThrow(streamId);
    await this.assertViewerAllowed(stream, userId, true);
    await this.assertMessageAllowed(streamId, userId, message);

    const comment = await liveChatRepository.create(toObjectId(streamId), toObjectId(userId), message);
    await liveStreamRepository.updateCounters(streamId, { totalComments: (stream.totalComments || 0) + 1 });

    const payload = { streamId, comment };
    SocketService.getIO().to(`live:${streamId}`).emit('live:comment', payload);
    return payload;
  }

  async listComments(streamId: string, limit = 50) {
    return liveChatRepository.list(toObjectId(streamId), limit);
  }

  async likeLive(streamId: string, userId: string, count = 1) {
    const stream = await this.getLiveStreamOrThrow(streamId);
    const likeIncrement = Math.max(1, Math.min(Number(count) || 1, 100));
    let likes = (stream.totalLikes || 0) + likeIncrement;
    
    // Update in-memory first
    const inMemoryData = inMemoryStreams.get(streamId);
    if (inMemoryData) {
      inMemoryData.likes += likeIncrement;
      likes = inMemoryData.likes;
    }
    SocketService.getIO().to(`live:${streamId}`).emit('live:like', { streamId, userId, likes });
    return { likes };
  }

  async sendGift(streamId: string, senderId: string, giftId: string, quantity = 1) {
    const stream = await this.getLiveStreamOrThrow(streamId);
    if (stream.host.toString() === senderId) {
      throw new Error('You cannot send gifts to your own live stream');
    }

    const gift = await giftRepository.findById(toObjectId(giftId));
    if (!gift || !gift.isActive) {
      throw new Error('Gift is not available');
    }

    const safeQuantity = Math.max(1, Math.min(Number(quantity) || 1, 100));
    const totalCoins = gift.coinCost * safeQuantity;
    const hostEarnings = Math.floor(totalCoins * 0.8);
    const platformRevenue = totalCoins - hostEarnings;
    const reference = `live:${streamId}:gift:${senderId}:${Date.now()}`;

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await walletRepository.adjustBalance(
          toObjectId(senderId),
          -totalCoins,
          'gift_sent',
          reference,
          { streamId, giftId, quantity: safeQuantity },
          session
        );
        await walletRepository.adjustBalance(
          stream.host,
          hostEarnings,
          'gift_received',
          reference,
          { streamId, giftId, from: senderId, quantity: safeQuantity },
          session
        );
      });
    } finally {
      await session.endSession();
    }

    await liveStreamRepository.incrementGiftTotals(streamId, {
      totalGifts: safeQuantity,
      totalCoins,
      hostEarnings,
      platformRevenue,
    });

    // Update in-memory
    const inMemoryData = inMemoryStreams.get(streamId);
    if (inMemoryData) {
      const currentCoins = inMemoryData.gifts.get(senderId) || 0;
      inMemoryData.gifts.set(senderId, currentCoins + totalCoins);
    }
    const payload = { streamId, senderId, gift, quantity: safeQuantity, totalCoins };
    SocketService.getIO().to(`live:${streamId}`).emit('live:gift', payload);
    this.scheduleLeaderboardBroadcast(streamId).catch((error) => {
      logger.warn('Unable to schedule live leaderboard broadcast:', error);
    });
    return payload;
  }

  async getLeaderboard(streamId: string, limit = 20) {
    const inMemoryData = inMemoryStreams.get(streamId);
    if (!inMemoryData) return [];

    return Array.from(inMemoryData.gifts.entries())
      .sort(([, a], [, b]) => b - a)
      .slice(0, limit)
      .map(([userId, coins]) => ({ userId, coins }));
  }

  async moderate(streamId: string, moderatorId: string, payload: any) {
    const stream = await this.getLiveStreamOrThrow(streamId);
    if (stream.host.toString() !== moderatorId) {
      throw new Error('Only the host can moderate this live stream');
    }

    const action = await liveModerationRepository.create({
      stream: toObjectId(streamId),
      host: stream.host,
      moderator: toObjectId(moderatorId),
      targetUser: payload.targetUser ? toObjectId(payload.targetUser) : undefined,
      action: payload.action,
      reason: payload.reason || '',
      durationSeconds: Number(payload.durationSeconds) || 0,
      word: payload.word || '',
    });

    SocketService.getIO().to(`live:${streamId}`).emit('live:moderation', { streamId, action });
    return action;
  }

  async getWallet(userId: string) {
    return walletRepository.getWallet(toObjectId(userId));
  }

  async getGifts() {
    await giftRepository.seedDefaults();
    return giftRepository.findActive();
  }

  async persistAnalytics(streamId: string) {
    const stream = await liveStreamRepository.findById(toObjectId(streamId));
    if (!stream) return null;

    // Closed pilot analytics come from confirmed transport membership.
    if (stream.pilot) return null;
    let viewerCount = stream.viewerCount || 0;
    let uniqueViewers = stream.viewerCount || 0;
    let totalLikes = stream.totalLikes || 0;
    
    // Try in-memory first
    const inMemoryData = inMemoryStreams.get(streamId);
    if (inMemoryData) {
      viewerCount = inMemoryData.viewers.size;
      uniqueViewers = inMemoryData.participants.size;
      totalLikes = inMemoryData.likes;
    }

    const analytics = await liveAnalyticsRepository.upsert(toObjectId(streamId), stream.host, {
      viewerCount,
      uniqueViewers,
      peakViewers: Math.max(stream.peakViewerCount || 0, viewerCount),
      totalLikes,
      totalComments: stream.totalComments || 0,
      totalGifts: stream.totalGifts || 0,
      totalCoins: stream.totalCoins || 0,
      startedAt: stream.startedAt,
      endedAt: stream.endedAt,
      duration: stream.duration || 0,
    });

    await liveStreamRepository.updateCounters(streamId, {
      viewerCount,
      peakViewerCount: Math.max(stream.peakViewerCount || 0, viewerCount),
      totalLikes,
    });

    return analytics;
  }

  async cleanupLiveState(streamId: string) {
    // Clean up in-memory
    inMemoryStreams.delete(streamId);
    inMemoryActiveStreams.delete(streamId);
    this.clearScheduledViewerFlush(streamId);
    this.clearScheduledLeaderboardBroadcast(streamId);
  }

  private async getLiveStreamOrThrow(streamId: string) {
    const stream = await liveStreamRepository.findById(toObjectId(streamId));
    if (!stream || stream.status !== 'live') {
      throw new Error('Live stream is not active');
    }
    return stream;
  }

  private async scheduleViewerCountFlush(streamId: string) {
    const delayMs = LIVE_VIEWER_FLUSH_THROTTLE_MS;
    const flushWindow = Math.floor(Date.now() / delayMs);
    const jobId = `viewer-count:${streamId}:${flushWindow}`;

    if (inMemoryViewerFlushLocks.has(streamId)) return;

    const timer = setTimeout(() => {
      inMemoryViewerFlushLocks.delete(streamId);
      this.persistAnalytics(streamId).catch((error) => {
        logger.warn('In-memory live viewer flush failed:', error);
      });
    }, delayMs);
    timer.unref();
    inMemoryViewerFlushLocks.set(streamId, timer);
  }

  private clearScheduledViewerFlush(streamId: string) {
    const timer = inMemoryViewerFlushLocks.get(streamId);
    if (!timer) return;

    clearTimeout(timer);
    inMemoryViewerFlushLocks.delete(streamId);
  }

  private async scheduleLeaderboardBroadcast(streamId: string) {
    const delayMs = LIVE_LEADERBOARD_BROADCAST_THROTTLE_MS;

    this.scheduleInMemoryLeaderboardBroadcast(streamId, delayMs);
  }

  private scheduleInMemoryLeaderboardBroadcast(streamId: string, delayMs: number) {
    if (inMemoryLeaderboardBroadcastTimers.has(streamId)) return;

    const timer = setTimeout(() => {
      inMemoryLeaderboardBroadcastTimers.delete(streamId);
      this.broadcastLeaderboard(streamId).catch((error) => {
        logger.warn('Live leaderboard broadcast failed:', error);
      });
    }, delayMs);
    timer.unref();
    inMemoryLeaderboardBroadcastTimers.set(streamId, timer);
  }

  private async broadcastLeaderboard(streamId: string) {
    const leaderboard = await this.getLeaderboard(streamId);
    SocketService.getIO().to(`live:${streamId}`).emit('live:leaderboard', leaderboard);
  }

  private clearScheduledLeaderboardBroadcast(streamId: string) {
    const timer = inMemoryLeaderboardBroadcastTimers.get(streamId);
    if (!timer) return;

    clearTimeout(timer);
    inMemoryLeaderboardBroadcastTimers.delete(streamId);
  }

  private async assertViewerAllowed(stream: any, userId: string, commenting = false) {
    const streamId = stream._id.toString();
    const isBanned = await liveModerationRepository.isRestricted(toObjectId(streamId), toObjectId(userId), 'ban');
    if (isBanned) throw new Error('You are banned from this live stream');

    if (commenting) {
      const isMuted = await liveModerationRepository.isRestricted(toObjectId(streamId), toObjectId(userId), 'mute');
      if (isMuted) throw new Error('You are muted in this live stream');
    }
  }

  private async assertMessageAllowed(streamId: string, userId: string, message: string) {
    const normalized = message.toLowerCase();
    const blockedWords = await liveModerationRepository.getBlockedWords(toObjectId(streamId));
    if (blockedWords.some((word) => normalized.includes(word.toLowerCase()))) {
      throw new Error('Message contains blocked words');
    }

    const now = Date.now();
    const cooldownMs = 2000;
    
    // Check in-memory cooldown
    const inMemoryData = inMemoryStreams.get(streamId);
    if (inMemoryData) {
      const cooldownEnd = inMemoryData.commentCooldowns.get(userId) || 0;
      if (cooldownEnd > now) {
        throw new Error('Please wait before sending another comment');
      }
      inMemoryData.commentCooldowns.set(userId, now + cooldownMs);
    }
  }

  private async notifyFollowers(host: Types.ObjectId, stream: any) {
    const followerIds = await followRepository.getFollowerIds(host);
    await Promise.allSettled(
      followerIds.map((recipient) =>
        notificationService.createNotification({
          recipient: toObjectId(recipient),
          sender: host,
          type: 'live_started',
          text: stream.title,
        })
      )
    );
  }

  private serializeStream(stream: any) {
    const source = typeof stream.toObject === 'function' ? stream.toObject() : stream;
    return {
      ...source,
      id: source._id?.toString(),
      host: source.host,
    };
  }
}

export const livestreamService = new LivestreamService();
