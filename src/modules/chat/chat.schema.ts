import mongoose, { Schema } from 'mongoose';
import { IChat, IMessage } from './chat.interface';

const ReactionSchema = new Schema({
  emoji: { type: String, required: true },
  users: [{ type: Schema.Types.ObjectId, ref: 'User' }],
});

const MessageSchema = new Schema<IMessage>(
  {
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

// Indexes
ChatSchema.index({ participants: 1, isDeleted: 1, updatedAt: -1, _id: -1 });
MessageSchema.index({ chat: 1, isDeleted: 1, createdAt: -1, _id: -1 });
MessageSchema.index({ chat: 1, sender: 1, readBy: 1, isDeleted: 1 });

export const Chat = mongoose.model<IChat>('Chat', ChatSchema);
export const Message = mongoose.model<IMessage>('Message', MessageSchema);
