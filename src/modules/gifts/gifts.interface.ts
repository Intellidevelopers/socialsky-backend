import { Document } from 'mongoose';

export interface IGift extends Document {
  name: string;
  icon: string;
  animation?: string;
  coinCost: number;
  category: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
