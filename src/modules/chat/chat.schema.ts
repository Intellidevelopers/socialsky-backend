import mongoose, { Schema } from 'mongoose';
import { IChat, IMessage } from './chat.interface';

const ReactionSchema = new Schema({
  emoji: { type: String, required: true },
  users: [{ type: Schema.Types.ObjectId, ref: 'User' }],
});

const MessageSchema = new Schema<IMessage>(
  {
    tempId: { type: String, select: false },
    chat: {
      type: Schema.Types.ObjectId,
      ref: 'Chat',
      required: true,
      index: true,
    },
    sender: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    text: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    metadata: {
      shareType: { type: String, enum: ['post', 'reel', 'profile', 'story'] },
      shareTargetId: { type: String },
      storyAction: { type: String, enum: ['reply', 'like'] },
      storyPreviewUrl: { type: String },
    },
    media: [
      {
        url: { type: String, required: true },
        mediaType: { type: String, enum: ['image', 'video'], required: true },
        thumbnail: { type: String },
        duration: { type: Number },
      },
    ],
    replyTo: {
      type: Schema.Types.ObjectId,
      ref: 'Message',
      default: null,
    },
    forwardFrom: {
      user: { type: Schema.Types.ObjectId, ref: 'User' },
      message: { type: Schema.Types.ObjectId, ref: 'Message' },
    },
    reactions: [ReactionSchema],
    isDeleted: {
      type: Boolean,
      default: false,
    },
    deletedFor: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    isEdited: {
      type: Boolean,
      default: false,
    },
    readBy: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    seenAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

const ChatSchema = new Schema<IChat>(
  {
    pairKey: String,
    requestState: { type: String, enum: ['pending', 'declined', 'accepted'] },
    requestRecipient: { type: Schema.Types.ObjectId, ref: 'User' },
    requestNote: { type: String, maxlength: 240, select: false },
    participants: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
      },
    ],
    lastMessage: {
      type: Schema.Types.ObjectId,
      ref: 'Message',
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    deletedFor: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
  },
  { timestamps: true }
);

// Only chats created or claimed by the consent flow have a canonical key.
ChatSchema.index({ pairKey: 1 }, { unique: true, partialFilterExpression: { pairKey: { $type: 'string' } } });
ChatSchema.index({ requestRecipient: 1, requestState: 1, _id: -1 });
ChatSchema.index({ participants: 1, isDeleted: 1, updatedAt: -1, _id: -1 });
MessageSchema.index({ chat: 1, isDeleted: 1, createdAt: -1, _id: -1 });
MessageSchema.index({ chat: 1, sender: 1, readBy: 1, isDeleted: 1 });

export const Chat = mongoose.model<IChat>('Chat', ChatSchema);
export const Message = mongoose.model<IMessage>('Message', MessageSchema);
