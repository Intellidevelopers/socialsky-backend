import { Types } from 'mongoose';
import { Sound } from './sound.schema';
import { ISound, SoundQueryDto } from './sound.interface';
import logger from '../../shared/logger';
import { storageService } from '../../shared/services/storage.service';
import { ValidationError } from '../../shared/errors/app-error';
import { AuthorizationError } from '../../shared/errors/app-error';

export class SoundService {
  /**
   * Seed royalty-free development test sounds if database collection is empty.
   */
  async ensureSeeded(): Promise<void> {
    const count = await Sound.countDocuments();
    if (count > 0) return;

    const seedSounds = [
      {
        title: 'Chill Lo-Fi Beat',
        artist: 'RoyaltyFree Library',
        audioUrl: 'https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=lofi-study-112191.mp3',
        coverUrl: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=500&auto=format&fit=crop&q=60',
        duration: 35,
        usageCount: 154,
        source: 'test' as const,
        license: 'Pixabay License / Free for Commercial and Non-Commercial use',
        isOriginal: false,
        metadata: { genre: 'Lo-Fi', mood: 'Relaxed' },
      },
      {
        title: 'Energetic Trap Anthem',
        artist: 'FreeBeats Lab',
        audioUrl: 'https://cdn.pixabay.com/download/audio/2022/03/15/audio_c8c8a73467.mp3?filename=trap-future-bass-royalty-free-music-14032.mp3',
        coverUrl: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=500&auto=format&fit=crop&q=60',
        duration: 45,
        usageCount: 230,
        source: 'test' as const,
        license: 'Creative Commons 0 / Public Domain',
        isOriginal: false,
        metadata: { genre: 'Trap', mood: 'Energetic' },
      },
      {
        title: 'Summer Pop Groove',
        artist: 'OpenAudio Project',
        audioUrl: 'https://cdn.pixabay.com/download/audio/2022/01/18/audio_d0a13f69d2.mp3?filename=summer-travel-109404.mp3',
        coverUrl: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=500&auto=format&fit=crop&q=60',
        duration: 30,
        usageCount: 98,
        source: 'test' as const,
        license: 'Royalty-Free Open Audio',
        isOriginal: false,
        metadata: { genre: 'Pop', mood: 'Uplifting' },
      },
      {
        title: 'Cyberpunk Synthwave',
        artist: 'Neon Wave CC',
        audioUrl: 'https://cdn.pixabay.com/download/audio/2021/09/06/audio_731427c390.mp3?filename=synthwave-80s-110045.mp3',
        coverUrl: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=500&auto=format&fit=crop&q=60',
        duration: 40,
        usageCount: 312,
        source: 'test' as const,
        license: 'Free CC-BY 4.0',
        isOriginal: false,
        metadata: { genre: 'Synthwave', mood: 'Futuristic' },
      },
      {
        title: 'Acoustic Morning Sunshine',
        artist: 'Guitar Dreams',
        audioUrl: 'https://cdn.pixabay.com/download/audio/2022/05/16/audio_db6591201e.mp3?filename=acoustic-guitars-ambient-111163.mp3',
        coverUrl: 'https://images.unsplash.com/photo-1445307806294-bff7f67ff225?w=500&auto=format&fit=crop&q=60',
        duration: 28,
        usageCount: 85,
        source: 'test' as const,
        license: 'Royalty-Free / Free for creator platforms',
        isOriginal: false,
        metadata: { genre: 'Acoustic', mood: 'Calm' },
      },
    ];

    await Sound.insertMany(seedSounds);
    logger.info(`[SoundService] Seeded ${seedSounds.length} royalty-free development test sounds`);
  }

  async searchSounds(query: SoundQueryDto, userId?: Types.ObjectId): Promise<{ sounds: ISound[]; total: number }> {
    await this.ensureSeeded();

    const limit = Math.min(Number(query.limit) || 20, 50);
    const page = Math.max(Number(query.page) || 1, 1);
    const skip = (page - 1) * limit;

    const filter: Record<string, any> = userId ? { $or: [{ source: { $ne: 'upload' } }, { owner: userId }] } : { source: { $ne: 'upload' } };
    if (query.source) filter.source = query.source;

    if (query.q && query.q.trim()) {
      const escaped = query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$and = [{ $or: [
        { title: { $regex: escaped, $options: 'i' } },
        { artist: { $regex: escaped, $options: 'i' } },
      ] }];
    }

    const [sounds, total] = await Promise.all([
      Sound.find(filter)
        .sort({ usageCount: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Sound.countDocuments(filter),
    ]);

    return { sounds: sounds as unknown as ISound[], total };
  }

  async getTrending(limit = 15, userId?: Types.ObjectId): Promise<ISound[]> {
    await this.ensureSeeded();
    const filter: Record<string, any> = userId
      ? { $or: [{ source: { $ne: 'upload' as const } }, { owner: userId }] }
      : { source: { $ne: 'upload' as const } };
    return Sound.find(filter)
      .sort({ usageCount: -1, updatedAt: -1 })
      .limit(Math.min(limit, 30))
      .lean() as unknown as Promise<ISound[]>;
  }

  async getSoundById(id: string | Types.ObjectId): Promise<ISound | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    return Sound.findById(id).lean() as unknown as Promise<ISound | null>;
  }

  assertCanUseSound(sound: ISound, userId: Types.ObjectId): void {
    if (sound.source !== 'upload') return;
    if (!sound.owner || sound.owner.toString() !== userId.toString()) {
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
