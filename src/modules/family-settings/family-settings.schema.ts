import { Schema, Types } from 'mongoose';

export const dailyChoices = [30, 45, 60, 90, 120] as const;
export const breakChoices = [15, 30, 45, 60] as const;

export type Pair = {
  id: string;
  state: 'invite' | 'request' | 'waiting' | 'paired';
  minutes: number;
  peer?: Types.ObjectId;
  expiresAt?: Date;
  digest?: string;
};

export interface Wellbeing {
  activity?: { affirmation?: number; sound?: number; resource?: number };
  dailyMinutes?: number;
  breakMinutes?: number;
  liveViewing?: boolean;
  pair?: Pair;
}

const pairSchema = new Schema<Pair>({
  id: { type: String, required: true },
  state: { type: String, enum: ['invite', 'request', 'waiting', 'paired'], required: true },
  minutes: { type: Number, enum: [...dailyChoices], required: true },
  peer: Schema.Types.ObjectId,
  expiresAt: Date,
  digest: String,
}, { _id: false, id: false });

// Embedded and hidden by default. A user has at most one invitation or pair.
// There is no cross-account time log or content history.
export const wellbeingSchema = new Schema<Wellbeing>({
  activity: { affirmation: { type: Number, default: 0 }, sound: { type: Number, default: 0 }, resource: { type: Number, default: 0 } },
  dailyMinutes: { type: Number, enum: [0, ...dailyChoices] },
  breakMinutes: { type: Number, enum: [0, ...breakChoices] },
  liveViewing: Boolean,
  pair: { type: pairSchema, default: undefined },
}, { _id: false });
