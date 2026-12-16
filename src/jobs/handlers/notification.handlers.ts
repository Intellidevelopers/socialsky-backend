import { Types } from 'mongoose';
import { Chat, Message } from '../../modules/chat/chat.schema';
import { Follow } from '../../modules/follow/follow.schema';
import { eligiblePushTokens } from '../../modules/notifications-settings/delivery-policy';
import type { Expo, ExpoPushTicket } from 'expo-server-sdk' with { 'resolution-mode': 'import' };
import { visibleAuthorIds, visiblePostIds } from '../../shared/services/audience.service';
import { storyRepository } from '../../modules/story/story.repository';
import { JOB_TYPES } from '../constants/job-types';
import { PermanentJobError } from '../services/job.retry.service';
import { jobService } from '../services/job.service';
import { JobHandler, JobPayload, PushNotificationPayload } from '../types/job.types';

let client: Promise<Expo> | undefined;
export const pushProvider = {
  async get() {
    client ??= import('expo-server-sdk').then(({ Expo }) =>
      new Expo({ accessToken: process.env.EXPO_ACCESS_TOKEN || undefined }));
    return client;
  },
};

async function allowed({ data }: PushNotificationPayload) {
  const { recipientId, senderId, postId, type, storyId, chatId, messageId } = data ?? {};
  const linksStory = type === 'mention_story' || type === 'new_story';
  if (linksStory && (typeof recipientId !== 'string' || typeof senderId !== 'string')) return false;
  if (typeof recipientId !== 'string') return true;
  if (typeof senderId === 'string' && !(await visibleAuthorIds(recipientId, [senderId])).has(senderId)) return false;
  if (linksStory && typeof storyId !== 'string') return false;
  if (linksStory && typeof storyId === 'string' && typeof senderId === 'string') {
    return storyRepository.canOpenNotification(storyId, senderId, recipientId, type === 'mention_story');
  }
  if (type === 'new_post' || type === 'new_reel' || type === 'live_started') {
    if (typeof senderId !== 'string' || !await Follow.exists({ follower: recipientId, following: senderId })) return false;
  }
  if (type === 'chat_message' || type === 'story_like' || type === 'story_reply' || type === 'share') {
    if (typeof senderId !== 'string' || typeof chatId !== 'string' || !Types.ObjectId.isValid(chatId)) return false;
    const current = { isDeleted: false, deletedFor: { $ne: recipientId } };
    if (!await Chat.exists({
      ...current, _id: chatId, participants: { $all: [senderId, recipientId], $size: 2 },
      requestState: { $in: [null, 'accepted'] },
    })) return false;
    // Legacy share jobs had no message ID. A current chat and visible
    // target are still required for those queued before this rollout.
    if (messageId !== undefined || type !== 'share') {
      if (typeof messageId !== 'string' || !Types.ObjectId.isValid(messageId) ||
          !await Message.exists({ ...current, _id: messageId, chat: chatId, sender: senderId })) return false;
    }
  }
  if (typeof postId === 'string' && !(await visiblePostIds(recipientId, [postId])).has(postId)) return false;
  return true;
}

const permanent = new Set(['DeviceNotRegistered', 'MessageTooBig', 'DeveloperError', 'InvalidCredentials']);

export const handleSendPushNotification: JobHandler = async (job, context) => {
  const payload = job.payload as PushNotificationPayload;
  if (!await allowed(payload)) {
    await jobService.checkpoint(job, { outcome: 'suppressed' });
    return;
  }
  const { Expo } = await import('expo-server-sdk');
  const provider = await pushProvider.get();
  const tokens = [...new Set(payload.pushTokens)];
  const indices = new Map(tokens.map((token, index) => [token, index]));
  const settled = new Set((job.metadata?.settled as number[] | undefined) ?? []);
  let rejected = Number(job.metadata?.rejected ?? 0);
  const messages = tokens.flatMap((to, index) => {
    if (settled.has(index)) return [];
    if (!Expo.isExpoPushToken(to)) {
      settled.add(index);
      rejected++;
      return [];
    }
    return [{
      to, sound: 'default', title: payload.title, body: payload.body, data: payload.data,
      priority: 'high' as const, channelId: 'default',
    }];
  });

  let suppressed = 0;
  for (const batch of provider.chunkPushNotifications(messages)) {
    await context.heartbeat();
    // Recheck after the heartbeat and on every retry. Keep original indices
    // so a settled or opted-out token cannot be retried as another token.
    const permitted = new Set(await eligiblePushTokens({ ...payload, pushTokens: batch.map(item => String(item.to)) }));
    const chunk = batch.filter(item => {
      const token = String(item.to);
      if (permitted.has(token)) return true;
      settled.add(indices.get(token)!);
      suppressed++;
      return false;
    });
    if (!chunk.length) continue;
    let tickets: ExpoPushTicket[];
    try {
      tickets = await provider.sendPushNotificationsAsync(chunk);
    } catch {
      // Provider exceptions can contain device tokens and notification bodies.
      throw new Error('Push provider unavailable');
    }
    const ticketIds: string[] = [];
    for (let i = 0; i < chunk.length; i++) {
      const ticket = tickets[i];
      const index = indices.get(String(chunk[i].to))!;
      if (ticket?.status === 'ok' && ticket.id) {
        settled.add(index);
        ticketIds.push(ticket.id);
      } else if (ticket?.status === 'error' && permanent.has(ticket.details?.error ?? '')) {
        settled.add(index);
        rejected++;
      }
    }

    // Checkpoint successful tokens and their receipt work together. On a
    // partial retry only unresolved tokens are sent back to the provider.
    await jobService.withLease(job, async session => {
      await jobService.checkpoint(job, { settled: [...settled], rejected }, session);
      if (ticketIds.length) {
        await jobService.enqueue(JOB_TYPES.CHECK_PUSH_RECEIPTS, {
          sendJobId: job._id.toString(), ticketIds,
        }, {
          session, dedupeKey: `receipts:${job._id}:${ticketIds[0]}`, delayMs: 15 * 60_000, maxAttempts: 5,
        });
      }
    });
  }
  if (suppressed) await jobService.checkpoint(job, {
    settled: [...settled], rejected, outcome: suppressed === tokens.length ? 'suppressed' : 'partial', suppressed,
  });
  if (settled.size < tokens.length) throw new Error('Push ticket unavailable');
  if (!tokens.length || rejected) throw new PermanentJobError('Push recipient rejected');
};

export const handleCheckPushReceipts: JobHandler = async (job, context) => {
  const { ticketIds } = job.payload as JobPayload<'check-push-receipts'>;
  const provider = await pushProvider.get();
  let accepted = 0;
  let rejected = 0;
  for (const ids of provider.chunkPushNotificationReceiptIds(ticketIds)) {
    await context.heartbeat();
    const receipts = await provider.getPushNotificationReceiptsAsync(ids)
      .catch(() => { throw new Error('Push receipt provider unavailable'); });
    for (const id of ids) {
      if (receipts[id]?.status === 'ok') accepted++;
      if (receipts[id]?.status === 'error') rejected++;
    }
  }
  const pending = ticketIds.length - accepted - rejected;
  await jobService.checkpoint(job, { accepted, rejected, pending });
  if (pending) throw new Error('Push receipts still pending');
  if (rejected) throw new PermanentJobError('Push receipt rejected');
};
