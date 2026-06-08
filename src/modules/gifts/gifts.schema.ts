import mongoose, { Schema } from 'mongoose';
import { IGift } from './gifts.interface';

const GiftSchema = new Schema<IGift>(
  {
    name: { type: String, required: true, unique: true, trim: true },
    icon: { type: String, required: true },
    animation: { type: String, default: null },
    coinCost: { type: Number, required: true, min: 1, index: true },
    category: { type: String, default: 'classic', index: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export const Gift = mongoose.model<IGift>('Gift', GiftSchema);
export default Gift;
