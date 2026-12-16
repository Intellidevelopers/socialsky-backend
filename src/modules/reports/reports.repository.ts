import { Types } from 'mongoose';
import { Report } from './reports.schema';
import { IReport } from './reports.interface';

export class ReportRepository {
  async create(data: Partial<IReport>): Promise<IReport> {
    const report = new Report(data);
    return report.save();
  }

  async findById(id: Types.ObjectId): Promise<IReport | null> {
    return Report.findById(id).populate('reporter', '_id username fullName profilePhoto');
  }

  async findByReporter(reporterId: Types.ObjectId): Promise<IReport[]> {
    return Report.find({ reporter: reporterId }).select('-reviewer -appeal.reviewer').sort({ createdAt: -1 });
  }

  async updateStatus(id: Types.ObjectId, status: IReport['status']): Promise<IReport | null> {
    return Report.findByIdAndUpdate(id, { status }, { returnDocument: 'after' });
  }
}

export const reportRepository = new ReportRepository();
