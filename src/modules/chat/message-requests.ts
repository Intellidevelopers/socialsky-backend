import { canInteract } from '../privacy-safety/interactions';
import mongoose, { Types } from 'mongoose';
import { AppError, NotFoundError, ValidationError } from '../../shared/errors/app-error';
import { canMessage, filterPeople, idOf } from '../../shared/services/audience.service';
import { Follow } from '../follow/follow.schema';
import { IChat } from './chat.interface';
import { chatRepository } from './chat.repository';
import { Chat, Message } from './chat.schema';

type Id = Types.ObjectId;
type Consent = Pick<IChat, '_id' | 'requestState' | 'lastMessage'>;

// Pre-consent clients sometimes created a chat simply by visiting a profile.
// Only actual conversation history can grandfather a legacy chat.
export async function hasConsent(chat: Consent) {
  if (chat.requestState) return chat.requestState === 'accepted';
  return !!chat.lastMessage || !!await Message.exists({ chat: chat._id, isDeleted: false });
}

const pairKey = (a: Id, b: Id) => [String(a), String(b)].sort().join(':');
const unavailable = () => new NotFoundError('Chat unavailable');
const needsConsent = () => new AppError({
  code: 'MESSAGE_REQUEST_REQUIRED', statusCode: 403, message: 'Open this person’s profile to request a conversation.',
});

export async function contactAccess(sender: Id, recipient: Id, chat: IChat | null) {
  if (chat?.requestState === 'declined') return 'closed';
  if (chat?.requestState === 'pending') {
    return String(chat.requestRecipient) === String(sender) ? 'incoming' : 'pending';
  }
  if (chat && await hasConsent(chat)) return 'open';
  // A sender following a stranger does not confer the stranger's permission.
  if (await Follow.exists({ follower: recipient, following: sender })) return 'open';
  if (!await canInteract('messageRequests', String(recipient), String(sender))) return 'closed';
  return await canMessage(String(recipient), String(sender)) ? 'request' : 'closed';
}

// The same partial unique key guards both the first direct send and the request
// path. Simultaneous visits and cross-requests cannot create a second channel.
async function claimPair(sender: Id, recipient: Id, empty: IChat | null, note?: string) {
  const key = pairKey(sender, recipient);
  const values = { pairKey: key, ...(note !== undefined
    ? { requestState: 'pending' as const, requestRecipient: recipient, requestNote: note }
    : { requestState: 'accepted' as const }) };
  try {
    if (!empty) return await Chat.create({ participants: [sender, recipient], ...values });
    const claimed = await Chat.findOneAndUpdate(
      { _id: empty._id, requestState: null, lastMessage: null, isDeleted: false },
      { $set: { ...values, deletedFor: [] } }, { returnDocument: 'after' },
    );
    if (claimed) return claimed;
  } catch (error: any) {
    if (error.code !== 11000) throw error;
  }
  const winner = await Chat.findOne({ pairKey: key, isDeleted: false });
  if (!winner) throw unavailable();
  return winner;
}

export async function resolveDirectChat(sender: Id, recipient: Id): Promise<IChat> {
  if (!await canMessage(String(sender), String(recipient))) throw unavailable();
  const chat = await chatRepository.findChatByParticipants([sender, recipient]);
  if (chat && await hasConsent(chat)) return chat;
  if (chat?.requestState || !await Follow.exists({ follower: recipient, following: sender })) throw needsConsent();
  const created = await claimPair(sender, recipient, chat);
  if (!await hasConsent(created)) throw needsConsent();
  return created;
}

export async function requestConversation(sender: Id, recipient: Id, note: string) {
  if (!await canMessage(String(sender), String(recipient))) throw unavailable();
  const chat = await chatRepository.findChatByParticipants([sender, recipient]);
  const access = await contactAccess(sender, recipient, chat);
  if (access === 'closed') throw unavailable();
  if (access === 'pending') return { access };
  if (access !== 'request') throw new AppError({
    code: 'CHAT_STATE_CHANGED', statusCode: 409, message: 'Conversation changed. Refresh this chat.',
  });
  const claimed = await claimPair(sender, recipient, chat, note);
  if (claimed.requestState !== 'pending' || String(claimed.requestRecipient) !== String(recipient)) {
    throw needsConsent();
  }
  return { access: 'pending' };
}

export async function listRequests(recipient: Id, before?: string) {
  if (before !== undefined && !/^[a-f0-9]{24}$/i.test(before)) throw new ValidationError('Invalid request cursor');
  const limit = 20;
  const rows = await Chat.find({
    requestRecipient: recipient, requestState: 'pending', isDeleted: false,
    ...(before && { _id: { $lt: new Types.ObjectId(before) } }),
  }).sort({ _id: -1 }).limit(limit + 1)
    .select('participants requestNote updatedAt').populate('participants', '_id username fullName profilePhoto').lean();
  const page = rows.slice(0, limit);
  const incoming = page.map(row => ({
    _id: row._id, sender: row.participants.find(person => idOf(person) !== String(recipient)),
    note: row.requestNote, createdAt: row.updatedAt,
  }));
  const requests = await filterPeople(String(recipient), incoming, row => idOf(row.sender));
  return { requests, nextCursor: rows.length > limit ? String(page[limit - 1]._id) : null };
}

export async function decideRequest(recipient: Id, id: Id, decision: 'accept' | 'decline') {
  const filter = { _id: id, requestRecipient: recipient, participants: recipient, requestState: 'pending' as const, isDeleted: false };
  const row = await Chat.findOne(filter).select('participants').lean();
  const sender = row?.participants.find(person => String(person) !== String(recipient));
  if (!sender || !await canMessage(String(recipient), String(sender))) throw unavailable();
  if (decision === 'accept' && !await canMessage(String(sender), String(recipient))) throw unavailable();

  const accepted = decision === 'accept';
  return mongoose.connection.transaction(async session => {
    const old = await Chat.findOneAndUpdate(filter, {
      $set: { requestState: accepted ? 'accepted' : 'declined' }, $unset: { requestNote: 1, requestRecipient: 1 },
    }, { session, returnDocument: 'before' }).select('+requestNote');
    if (!old) throw unavailable();
    // Only an explicit acceptance moves the introduction to the ordinary inbox.
    // Review, decline and retry never write receipts, messages or push events.
    if (!accepted) return { accepted: false };
    const [message] = await Message.create([{ chat: id, sender, text: old.requestNote }], { session });
    await Chat.updateOne({ _id: id }, { $set: { lastMessage: message._id } }, { session });
    return { accepted: true, chatId: String(id) };
  });
}
