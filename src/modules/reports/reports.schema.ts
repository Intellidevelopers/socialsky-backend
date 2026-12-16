import mongoose, { Schema } from 'mongoose';
import { IReport } from './reports.interface';

const ReportSchema = new Schema<IReport>(
  {
    reporter: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    targetType: {
      type: String,
      enum: ['post', 'reel', 'comment', 'user'],
      required: true,
      index: true,
    },
    targetId: {
      type: Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    decision: String,
    reviewer: { type: Schema.Types.ObjectId, ref: 'User' },
    decidedAt: Date,
    appeal: {
      type: new Schema({
        status: { type: String, enum: ['pending','resolved','dismissed'], required: true },
        reason: { type: String, required: true, maxlength: 1000 },
        reviewer: { type: Schema.Types.ObjectId, ref: 'User' },
        decision: String,
        decidedAt: Date,
        createdAt: Date,
      }, { _id: false }),
      default: undefined,
    },
    status: {
      type: String,
      enum: ['pending', 'reviewed', 'resolved', 'dismissed'],
      default: 'pending',
      index: true,
    },
  },
  { timestamps: true }
);

export const Report = mongoose.model<IReport>('Report', ReportSchema);
