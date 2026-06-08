import { Types } from 'mongoose';
import { Gift } from './gifts.schema';

const DEFAULT_GIFTS = [
  { name: 'Rose', icon: 'rose', coinCost: 10, category: 'classic' },
  { name: 'Heart', icon: 'heart', coinCost: 25, category: 'classic' },
  { name: 'Diamond', icon: 'diamond', coinCost: 100, category: 'premium' },
  { name: 'Rocket', icon: 'rocket', coinCost: 1000, category: 'premium' },
  { name: 'Lion', icon: 'lion', coinCost: 5000, category: 'premium' },
  { name: 'Jet', icon: 'jet', coinCost: 10000, category: 'premium' },
];

export class GiftRepository {
  async seedDefaults(): Promise<void> {
    await Promise.all(
      DEFAULT_GIFTS.map((gift) =>
        Gift.updateOne({ name: gift.name }, { $setOnInsert: gift }, { upsert: true })
      )
    );
  }

  async findActive() {
    await this.seedDefaults();
    return Gift.find({ isActive: true }).sort({ coinCost: 1 }).exec();
  }

  async findById(id: string | Types.ObjectId) {
    await this.seedDefaults();
    return Gift.findOne({ _id: id, isActive: true }).exec();
  }
}

export const giftRepository = new GiftRepository();
