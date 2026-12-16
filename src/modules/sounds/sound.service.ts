import { Types } from 'mongoose';
import { Sound } from './sound.schema';
import { ISound, SoundQueryDto } from './sound.interface';
import logger from '../../shared/logger';
import { storageService } from '../../shared/services/storage.service';
import { ValidationError } from '../../shared/errors/app-error';
import { AuthorizationError } from '../../shared/errors/app-error';

export class SoundService {
  private available(userId?: Types.ObjectId) {
    return userId ? { $or: [{ source: 'licensed' }, { source: 'upload', owner: userId }] } : { source: 'licensed' };
  }

  async searchSounds(query: SoundQueryDto, userId?: Types.ObjectId): Promise<{ sounds: ISound[]; total: number }> {

    const limit = Math.min(Number(query.limit) || 20, 50);
    const page = Math.max(Number(query.page) || 1, 1);
    const skip = (page - 1) * limit;

    const filter: Record<string, any> = this.available(userId);
    if (typeof query.source === 'string') filter.$and = [{ source: query.source }];

    if (query.q && query.q.trim()) {
      const escaped = query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$and = [...(filter.$and || []), { $or: [
        { title: { $regex: escaped, $options: 'i' } },
        { artist: { $regex: escaped, $options: 'i' } },
      ] }];
    }

    const [sounds, total] = await Promise.all([
      Sound.find(filter).select('-metadata -owner')
        .sort({ usageCount: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Sound.countDocuments(filter),
    ]);

    return { sounds: sounds as unknown as ISound[], total };
  }

  async getTrending(limit = 15, userId?: Types.ObjectId): Promise<ISound[]> {
    const filter: Record<string, any> = this.available(userId);
    return Sound.find(filter).select('-metadata -owner')
      .sort({ usageCount: -1, updatedAt: -1 })
      .limit(Math.min(limit, 30))
      .lean() as unknown as Promise<ISound[]>;
  }

  async getSoundById(id: string | Types.ObjectId): Promise<ISound | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    return Sound.findOne({ _id: id, source: { $in: ['upload', 'licensed'] } }).select('-metadata').lean() as unknown as Promise<ISound | null>;
  }

  assertCanUseSound(sound: ISound, userId: Types.ObjectId): void {
    if (sound.source === 'licensed') return;
    if (sound.source !== 'upload' || !sound.owner || sound.owner.toString() !== userId.toString()) {
      throw new AuthorizationError('You can only use original sounds uploaded by your account');
    }
  }

  async incrementUsage(id: string | Types.ObjectId): Promise<void> {
    if (!id || !Types.ObjectId.isValid(id)) return;
    try {
      await Sound.findByIdAndUpdate(id, { $inc: { usageCount: 1 } });
    } catch (err) {
      logger.warn(`Failed to increment sound usage for ${id}:`, err);
    }
  }

  async uploadOriginalSound(userId: Types.ObjectId, file: Express.Multer.File, input: { title?: string; duration?: number }): Promise<ISound> {
    if (!file?.buffer?.length) throw new ValidationError('An audio file is required');
    const duration = Number(input.duration || 0);
    if (!Number.isFinite(duration) || duration <= 0 || duration > 600) {
      throw new ValidationError('Audio duration must be between 1 second and 10 minutes');
    }
    const title = (input.title || file.originalname.replace(/\.[^/.]+$/, '')).trim().slice(0, 120);
    if (!title) throw new ValidationError('A sound title is required');
    const key = storageService.buildObjectKey(`sounds/${userId.toString()}`, file.originalname);
    const uploaded = await storageService.uploadBuffer(key, file.buffer, file.mimetype);
    return Sound.create({
      title,
      artist: 'Original sound',
      audioUrl: uploaded.url,
      duration,
      usageCount: 0,
      source: 'upload',
      license: 'Creator-uploaded original audio',
      isOriginal: true,
      owner: userId,
      metadata: { storageKey: uploaded.key, contentType: file.mimetype },
    }) as unknown as ISound;
  }
}

export const soundService = new SoundService();
