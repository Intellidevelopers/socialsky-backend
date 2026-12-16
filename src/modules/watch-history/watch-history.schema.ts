import { Schema, model, Types } from 'mongoose';
import { IWatchHistoryItem } from '../auth/auth.interface';

const item = new Schema<IWatchHistoryItem & { userId: Types.ObjectId }>({
  userId: { type: Schema.Types.ObjectId, required: true },
  postId: { type: Schema.Types.ObjectId, required: true },
  watchedAt: { type: Date, required: true },
  progress: { type: Number, default: 0 },
}, { versionKey: false });
item.index({ userId: 1, postId: 1 }, { unique: true });
item.index({ userId: 1, watchedAt: -1, _id: -1 });
item.index({ postId: 1, userId: 1 });
export const WatchHistoryItem = model('WatchHistoryItem', item);

// Keep retry receipts separate from the user-visible history. Clearing history
// must not let a delayed HTTP retry recreate an entry or double-count a view.
const event = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true },
  eventId: { type: String, required: true, maxlength: 128 },
  createdAt: { type: Date, required: true, default: Date.now },
}, { versionKey: false });
event.index({ userId: 1, eventId: 1 }, { unique: true });
event.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });
export const WatchHistoryEvent = model('WatchHistoryEvent', event);
