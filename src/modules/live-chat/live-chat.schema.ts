import mongoose, { Schema } from 'mongoose';
import { ILiveComment } from './live-chat.interface';

const LiveCommentSchema = new Schema<ILiveComment>(
  {
    stream: { type: Schema.Types.ObjectId, ref: 'LiveStream', required: true, index: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    message: { type: String, required: true, trim: true, maxlength: 300 },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

LiveCommentSchema.index({ stream: 1, createdAt: -1 });

export const LiveComment = mongoose.model<ILiveComment>('LiveComment', LiveCommentSchema);
export default LiveComment;
