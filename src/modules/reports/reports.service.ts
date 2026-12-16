import Post from '../posts/posts.schema';
import { User } from '../auth/auth.schema';
import { ValidationError, NotFoundError } from '../../shared/errors/app-error';
import { requireVisiblePost } from '../../shared/services/audience.service';
import { Types } from 'mongoose';
import { reportRepository } from './reports.repository';
import { IReport } from './reports.interface';

export class ReportService {
  async createReport(
    userId: Types.ObjectId,
    data: {
      targetType: 'post' | 'reel' | 'comment' | 'user';
      targetId: string;
      reason: string;
      description?: string;
    }
  ): Promise<IReport> {
    if (data.targetType === 'user') {
      if (String(userId) === data.targetId.toLowerCase()) throw new ValidationError('Cannot report your own account');
      if (!await User.exists({ _id: data.targetId, deletedAt: null })) throw new NotFoundError('Account unavailable');
    } else if (data.targetType === 'comment') {
      const post = await Post.findOne({ comments: { $elemMatch: { _id: data.targetId, isDeleted: false } } }, '_id');
      if (!post) throw new NotFoundError('Comment unavailable');
      await requireVisiblePost(String(userId), String(post._id));
    } else {
      await requireVisiblePost(String(userId), data.targetId);
    }
    return reportRepository.create({
      reporter: userId,
      targetType: data.targetType,
      targetId: new Types.ObjectId(data.targetId),
      reason: data.reason,
      description: data.description,
    });
  }

  async getUserReports(userId: Types.ObjectId): Promise<IReport[]> {
    return reportRepository.findByReporter(userId);
  }

  async getReportDetails(reportId: string): Promise<IReport | null> {
    return reportRepository.findById(new Types.ObjectId(reportId));
  }
}

export const reportService = new ReportService();
