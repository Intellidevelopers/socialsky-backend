import mongoose from 'mongoose';
import { Report } from './reports.schema';
import { NotFoundError, ValidationError } from '../../shared/errors/app-error';
import { User } from '../auth/auth.schema';
import Post from '../posts/posts.schema';
import { SocketService } from '../../shared/services/socket.service';

export const pendingReports = () => Report.find({
  $or: [{ status: 'pending' }, { 'appeal.status': 'pending' }],
}).sort({ updatedAt: 1, _id: 1 }).limit(100).lean();

export async function appealReport(reporter: string, id: string, reason: string) {
  const updated = await Report.findOneAndUpdate(
    { _id: id, reporter, status: { $in: ['dismissed', 'resolved'] }, appeal: { $exists: false } },
    { $set: { appeal: { status: 'pending', reason, createdAt: new Date() } } },
    { returnDocument: 'after', projection: '-reviewer' }
  );
  if (!updated) throw new NotFoundError('Report unavailable for appeal');
  return updated;
}

// A decision and its action must commit together. A second reviewer cannot
// replace the first decision or claim the same pending appeal.
export async function decideReport(reviewer: string, id: string, decision: string, status: 'resolved' | 'dismissed') {
  const report = await mongoose.connection.transaction(async session => {
    const pending = await Report.findOne({
      _id: id, reporter: { $ne: reviewer }, reviewer: { $ne: reviewer },
      $or: [{ status: 'pending' }, { 'appeal.status': 'pending' }],
    }).session(session);
    if (!pending) throw new NotFoundError('Report unavailable');
    const target = pending.targetId;
    if (pending.targetType === 'user' && String(target) === reviewer) {
      throw new ValidationError('Another reviewer must handle this report');
    }
    if (status === 'resolved' && pending.status !== 'resolved') {
      if (pending.targetType === 'user') {
        const result = await User.updateOne({ _id: target, deletedAt: null },
          { $set: { suspendedAt: new Date(), devices: [], pushToken: null }, $inc: { tokenVersion: 1 } }, { session });
        if (!result.matchedCount) throw new NotFoundError('Account unavailable');
      } else {
        const comment = pending.targetType === 'comment';
        const result = await Post.updateOne(
          { ...(comment ? { 'comments._id': target } : { _id: target }), user: { $ne: reviewer } },
          { $set: { [comment ? 'comments.$.isDeleted' : 'isDeleted']: true } }, { session }
        );
        if (!result.matchedCount) throw new NotFoundError('Content unavailable');
      }
    }
    const record = { reviewer, decision, status, decidedAt: new Date() };
    if (pending.appeal) Object.assign(pending.appeal, record);
    else Object.assign(pending, record);
    await pending.save({ session });
    return pending;
  });
  if (report.targetType === 'user' && status === 'resolved') SocketService.disconnectUser(String(report.targetId));
  return report;
}
