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
