import { Types } from 'mongoose';
import { storyRepository } from './story.repository';
import { CreateStoryDto } from './story.types';
import { IStory, IStoryGroup } from './story.interface';
import cloudinary from '../../config/cloudinary';
import { redisClient } from '../../config/redis';
import logger from '../../shared/logger';

export class StoryService {
  async createStory(
    userId: Types.ObjectId,
    dto: CreateStoryDto,
    file?: Express.Multer.File
  ): Promise<IStory> {
    if (dto.type === 'text' && !dto.text) {
      throw new Error('Text is required for text stories');
    }
    if ((dto.type === 'image' || dto.type === 'video') && !file) {
      throw new Error(`Media file is required for ${dto.type} stories`);
    }

    let mediaUrl = '';
    
    if (file) {
      const isVideo = file.mimetype.startsWith('video');
      const uploadOptions = {
        folder: 'stories',
        resource_type: (isVideo ? 'video' : 'image') as 'video' | 'image',
      };

      const result: any = await new Promise((resolve, reject) => {
        cloudinary.uploader.upload_stream(uploadOptions, (error, result) => {
          if (error) reject(error);
          else resolve(result);
        }).end(file.buffer);
      });
      mediaUrl = result.secure_url;
    }

    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24);

    const storyData: Partial<IStory> = {
      user: userId,
      type: dto.type,
      mediaUrl: mediaUrl || undefined,
      text: dto.text,
      backgroundGradient: dto.backgroundGradient,
      textColor: dto.textColor,
      duration: dto.duration || 5000,
      expiresAt,
      seenBy: [userId],
    };

    return storyRepository.createStory(storyData);
  }

  async getStories(userId: Types.ObjectId): Promise<IStoryGroup[]> {
    const rawGroups = await storyRepository.getFeedStories(userId);
    const onlineUserIds = await redisClient.hKeys('online_users');
    const onlineSet = new Set(onlineUserIds);

    return rawGroups.map(group => {
      const stories = group.stories.map((s: any) => ({
        ...s,
        isSeen: s.seenBy.some((id: Types.ObjectId) => id.toString() === userId.toString()),
        viewsCount: s.seenBy.length
      }));

      return {
        userId: group.userId.toString(),
        username: group.username,
        fullName: group.fullName,
        profilePhoto: group.profilePhoto,
        isOnline: onlineSet.has(group.userId.toString()),
        hasUnseen: stories.some((s: any) => !s.isSeen),
        stories: stories
      };
    });
  }

  async markAsSeen(storyId: string, userId: Types.ObjectId): Promise<void> {
    await storyRepository.markAsSeen(new Types.ObjectId(storyId), userId);
  }

  async deleteStory(storyId: string, userId: Types.ObjectId): Promise<void> {
    const story = await storyRepository.findStoryById(new Types.ObjectId(storyId));
    if (!story) throw new Error('Story not found');
    if (story.user.toString() !== userId.toString()) throw new Error('Unauthorized');

    story.isDeleted = true;
    await story.save();
  }

  async checkUserHasStories(userId: string): Promise<boolean> {
    return storyRepository.hasActiveStories(new Types.ObjectId(userId));
  }
}

export const storyService = new StoryService();
