import { setTimeout as delay } from 'node:timers/promises';
import mongoose, { Types } from 'mongoose';
import type { Server } from 'socket.io';
import { Chat, Message } from '../../modules/chat/chat.schema';
import { hasConsent } from '../../modules/chat/message-requests';
import { messageView } from '../../modules/chat/message-view';
import { User } from '../../modules/auth/auth.schema';
import { Notification } from '../../modules/notifications/notifications.schema';
import { notificationRepository } from '../../modules/notifications/notifications.repository';
import { alertRecipient } from '../../modules/notifications-settings/delivery-policy';
import Post from '../../modules/posts/posts.schema';
import { canMessage, idOf } from './audience.service';
import { denySocket, MAX_SOCKET_BATCH, SocketService } from './socket.service';
import { recordSocketEvent, setSocketAdapterMetrics } from '../metrics/socket.metrics';
import logger from '../logger';

type Change = {
  collection: string;
  id: Types.ObjectId;
  op: string;
  fields: string[];
  recipient?: Types.ObjectId;
  tokenHash?: string;
  status?: string;
};

// Project only routing metadata on the database server. Never forward a raw
// change, a stored message body, or user/device records between processes.
function pipeline() {
  const user = User.collection.name;
  const messages = Message.collection.name;
  return [
    { $match: { $or: [
      { 'ns.coll': Notification.collection.name, operationType: 'insert' },
      { 'ns.coll': messages, operationType: { $in: ['insert','update'] } },
      { 'ns.coll': Post.collection.name, operationType: 'update',
        'updateDescription.updatedFields.mediaProcessingStatus': { $exists: true } },
      { 'ns.coll': user, operationType: { $in: ['update','replace','delete'] } },
      { 'ns.coll': 'tokenblacklists', operationType: 'insert' },
    ] } },
    { $project: {
      collection: '$ns.coll', id: '$documentKey._id', op: '$operationType',
      status: '$updateDescription.updatedFields.mediaProcessingStatus',
      recipient: '$fullDocument.recipient', tokenHash: '$fullDocument.tokenHash',
      fields: { $concatArrays: [
        { $map: { input: { $objectToArray: { $ifNull: ['$updateDescription.updatedFields', {}] } },
          as: 'field', in: '$$field.k' } },
        { $ifNull: ['$updateDescription.removedFields', []] },
      ] },
    } },
    { $match: { $or: [
      { collection: { $nin: [user, messages] } }, { op: { $ne: 'update' } },
      { collection: user, fields: /^(devices|tokenVersion|suspendedAt|deletedAt|isEmailVerified)(\.|$)/ },
      { collection: messages, fields: /^(text|isEdited|isDeleted|deletedFor|reactions|seenAt)(\.|$)/ },
    ] } },
  ];
}

// A page read updates one document per message. Batch only receipts already
// waiting on this cursor. There is no timer, cache, or cross-batch permission.
async function receipts(io: Server, changes: Change[]) {
  if (!io.sockets.sockets.size) return;
  const rows = await Message.find({ _id: { $in: changes.map(c => c.id) }, isDeleted: false })
    .select('chat sender seenAt readBy deletedFor metadata').lean();
  const byId = new Map(rows.map(row => [String(row._id),row]));
  const groups = new Map<string, typeof rows>();
  for (const { id } of changes) {
    const row = byId.get(String(id));
    if (!row?.seenAt || !io.sockets.adapter.rooms.has(String(row.sender))) continue;
    byId.delete(String(id)); // Repeated changes to the same row have one current state.
    const key = String(row.chat) + ':' + String(row.sender);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key,[row]);
  }
  for (const group of groups.values()) {
    const { chat: chatId, sender } = group[0];
    const chat = await Chat.findOne({ _id: chatId, isDeleted: false, deletedFor: { $ne: sender } })
      .select('participants lastMessage requestState').lean();
    if (!chat || chat.participants.length !== 2 || !chat.participants.some(p => p.equals(sender))) continue;
    const peer = chat.participants.find(p => !p.equals(sender));
    if (!peer || !await hasConsent(chat) || !await canMessage(String(sender),String(peer))) continue;
    if (!await User.exists({ _id: peer, 'privacy.readReceipts': { $ne: false } })) continue;
    const view = await messageView(sender, group);
    const frames = group.filter(row => row.readBy.some(p => p.equals(peer)) && view.allowed(row))
      .map(row => ({ messageId: String(row._id), chatId: String(chatId), seenBy: String(peer), seenAt: row.seenAt }));
    await SocketService.deliverBatch(io, String(sender), 'message_seen', frames);
  }
}

async function changedMessage(io: Server, { op, id, fields }: Change) {
  const row = await Message.findById(id).select('+tempId').lean();
  if (!row) return;
  const chat = await Chat.findOne({ _id: row.chat, isDeleted: false })
    .select('participants deletedFor lastMessage requestState').lean();
  if (!chat || chat.participants.length !== 2 || !chat.participants.some(p => p.equals(row.sender))) return;
  const local = chat.participants.filter(p => io.sockets.adapter.rooms.has(String(p)));
  if (!local.length || !await hasConsent(chat)) return;
  const sender = String(row.sender);
  const key = { messageId: String(id), chatId: String(chat._id) };
  const removed = fields.some(key => key.startsWith('deletedFor'));
  const reactions = fields.some(key => key.startsWith('reactions'));
  if (!row.isDeleted && !removed) {
    await Message.populate(row, [
      { path: 'sender', select: '_id username fullName profilePhoto', options: { lean:true } },
      { path: 'replyTo', options: { lean:true }, populate: { path:'sender', select:'_id username fullName profilePhoto' } },
      { path: 'forwardFrom.user', select: '_id username fullName profilePhoto', options: { lean:true } },
    ]);
  }
  for (const user of local) {
    const viewer = String(user);
    const peer = chat.participants.find(p => !p.equals(user));
    if (!peer || chat.deletedFor.some(p => p.equals(user)) || !await canMessage(viewer, String(peer))) continue;
    const deliver = (event: string, data: unknown) => SocketService.deliver(io, viewer, event, data);
    if (row.isDeleted) {
      if (fields.includes('isDeleted')) await deliver('message_deleted', key);
      continue;
    }
    if (removed) {
      if (row.deletedFor.some(p => p.equals(user))) await deliver('message_deleted_for_me', key);
      continue;
    }
    const view = (await messageView(user, [row])).format(row);
    if (!view) continue;
    if (op === 'insert') {
      await deliver('new_message', sender === viewer && row.tempId ? { ...view, tempId: row.tempId } : view);
    } else if (reactions) {
      // The stored aggregate has no actor. Send each viewer their own state.
      await deliver('message_reacted', { ...key, reactions: view.reactions });
    } else if (row.isEdited) {
      await deliver('message_edited', view);
    }
  }
}

async function dispatch(io: Server, change: Change) {
  if (!io.sockets.sockets.size) return;
  const { collection, id } = change;
  if (collection === 'tokenblacklists') {
    if (change.tokenHash) io.in('token:' + change.tokenHash).disconnectSockets(true);
    return;
  }
  if (collection === User.collection.name) {
    const members = io.sockets.adapter.rooms.get(String(id));
    if (!members) return;
    for (const socketId of [...members]) {
      const socket = io.sockets.sockets.get(socketId);
      if (socket) {
        try { await socket.data.checkSession(); } catch (error) { denySocket(socket, error); }
      }
    }
    return;
  }
  if (collection === Message.collection.name) return changedMessage(io, change);
  if (collection === Notification.collection.name) {
    const recipient = change.recipient;
    if (!recipient || !io.sockets.adapter.rooms.has(String(recipient))) return;
    const row = await notificationRepository.forDelivery(id, recipient);
    if (row && await alertRecipient(String(recipient), row.type, idOf(row.sender))) {
      await SocketService.deliver(io, String(recipient), 'notification', row);
    }
    return;
  }
  if (collection === Post.collection.name) {
    const post = await Post.collection.findOne({ _id:id, mediaType:'video', isDeleted:false },
      { projection: { user:1, mediaProcessingStatus:1, playbackUrl:1, mediaThumbnail:1, updatedAt:1 } });
    if (!post || post.mediaProcessingStatus !== change.status || !io.sockets.adapter.rooms.has(String(post.user))) return;
    const status = post.mediaProcessingStatus;
    await SocketService.deliver(io, String(post.user), 'post:video-processing', {
      postId: String(id), status, updatedAt: post.updatedAt,
      ...(status === 'ready' && { progress:100, playbackUrl:post.playbackUrl, thumbnailUrl:post.mediaThumbnail }),
    });
  }
}

// The driver resumes a transient cursor interruption. For a terminal gap,
// close transports (so clients reconnect and reconcile their durable inbox)
// and establish a new stream before admitting connections again.
export async function startCommittedRelay(io: Server) {
  const db = mongoose.connection.db;
  if (!db) throw Error('Connect to the replica set before starting the socket relay');
  const open = () => db.watch(pipeline(), { maxAwaitTimeMS: 500, batchSize: MAX_SOCKET_BATCH });
  let stream = open();
  let active = true;
  let ready = false;
  const shutdown = new AbortController();
  const consume = async () => {
    let backoff = 500;
    while (active) {
      try {
        let pending: Change[] = [];
        for await (const change of stream) {
          if (!active) break;
          const event = change as unknown as Change;
          const receipt = event.collection === Message.collection.name && event.fields.includes('seenAt');
          if (receipt) pending.push(event);
          if (pending.length && (!receipt || pending.length >= MAX_SOCKET_BATCH || !stream.bufferedCount())) {
            await receipts(io, pending);
            pending = [];
          }
          if (!receipt) await dispatch(io, event);
          recordSocketEvent('relay_processed');
        }
      } catch {
        // Failure to refresh visibility must also fail closed.
      }
      if (!active) return;
      ready = false;
      recordSocketEvent('relay_reset');
      setSocketAdapterMetrics('recovering', 'Stream interrupted');
      logger.warn('Committed socket relay interrupted. Reconnecting clients.');
      for (const socket of io.sockets.sockets.values()) socket.conn.close();
      await stream.close().catch(() => {});
      while (active && !ready) {
        await delay(backoff, undefined, { ref: false, signal: shutdown.signal }).catch(() => {});
        if (!active) return;
        try {
          stream = open();
          await stream.tryNext();
          if (!active) return;
          ready = true;
          backoff = 500;
          setSocketAdapterMetrics('mongo-stream');
        } catch {
          await stream.close().catch(() => {});
          backoff = Math.min(15000, backoff * 2);
        }
      }
    }
  };
  try {
    // Establish the change cursor before the first connection. There are no
    // local clients yet. Existing rows are read through the protected API.
    await stream.tryNext();
  } catch (error) {
    await stream.close().catch(() => {});
    throw error;
  }
  ready = true;
  setSocketAdapterMetrics('mongo-stream');
  const consuming = consume();
  return {
    available: () => active && ready,
    async close() {
      active = false;
      shutdown.abort();
      await stream.close();
      await consuming;
    },
  };
}
