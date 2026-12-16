import { createReadStream } from 'node:fs';
import { visibleAuthorIds, filterPeople } from '../../shared/services/audience.service';
import { Types } from 'mongoose';
import { storyRepository } from './story.repository';
import { CreateStoryDto } from './story.types';
import { IStory, IStoryGroup } from './story.interface';
import cloudinary from '../../config/cloudinary';
import logger from '../../shared/logger';
import { User } from '../auth/auth.schema';
import { sendPushNotification } from '../../shared/services/push-notification.service';
import { followService } from '../follow/follow.service';
import { mentionService } from '../mentions/mention.service';
import { hashtagService } from '../hashtags/hashtag.service';
import { resolveMentionedUsers } from '../../shared/utils/social-text.util';
import { chatService } from '../chat/chat.service';
import { AuthorizationError, NotFoundError, ValidationError } from '../../shared/errors/app-error';

export class StoryService {
  async createStory(
    userId: Types.ObjectId,
    dto: CreateStoryDto,
    file?: Express.Multer.File
  ): Promise<IStory> {
    if (dto.type === 'text' && !dto.text) {
      throw new Error('Text is required for text stories');
    }
    if (dto.type === 'video') {
      throw new Error('Video stories are not supported at this time');
    }
    if (dto.type === 'image' && !file) {
      throw new Error(`Image file is required for image stories`);
    }

    let mediaUrl = '';
    let thumbnailUrl = '';
    let mediaType: 'image' | 'video' | undefined;
    let duration = dto.duration || 5000;
    
    if (file) {
      const isVideo = file.mimetype.startsWith('video');
      
      if (isVideo) {
        throw new Error('Video files are not allowed for stories');
      }
      
      mediaType = 'image';
      
      const uploadOptions: any = {
        folder: 'stories',
        resource_type: 'image',
      };

      const result: any = await new Promise((resolve, reject) => {
        const target = cloudinary.uploader.upload_stream(uploadOptions, (error, result) => {
          if (error) reject(error);
          else resolve(result);
        });
          createReadStream(file.path).on("error", reject).pipe(target);
      });

      mediaUrl = result.secure_url;
    }

    // Process hashtags and mentions
    const hashtags = await hashtagService.syncText(dto.text || '', 'story');
    const mentionedUsers = await resolveMentionedUsers(dto.text || '', userId);
    const mentionIds = mentionedUsers.map(m => m._id);

    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24);

    const storyData: Partial<IStory> = {
      user: userId,
      type: dto.type,
      mediaType,
      mediaUrl: mediaUrl || undefined,
      thumbnailUrl: thumbnailUrl || undefined,
      text: dto.text,
      backgroundGradient: dto.backgroundGradient,
      textColor: dto.textColor,
      duration,
      expiresAt,
      seenBy: [userId],
      hashtags,
      mentions: mentionIds,
    };

    const story = await storyRepository.createStory(storyData);

    // Now update mentions with correct sourceId
    if (mentionedUsers.length > 0) {
      await mentionService.createMentions({
        text: dto.text || '',
        actorId: userId,
        sourceType: 'story',
        sourceId: story._id,
      });
    }

    // Notify followers who have enabled notifications for this user
    this.notifyFollowers(userId, String(story._id)).catch(err => logger.error('Error notifying followers about story:', err));

    return story;
  }

  private async notifyFollowers(creatorId: Types.ObjectId, storyId: string) {
    const creator = await User.findById(creatorId);
    if (!creator) return;

    // Find users who have this creator in their storyNotificationsFrom list
    const subscribers = await User.find({
      storyNotificationsFrom: creatorId,
      pushToken: { $exists: true, $ne: null }
    });

    for (const sub of subscribers) {
      if (sub.pushToken && (await visibleAuthorIds(String(sub._id), [String(creatorId)])).has(String(creatorId))) {
        sendPushNotification(
          sub.pushToken,
          'New Story',
          `${creator.username} shared a new story!`,
          { type: 'new_story', storyId, senderId: String(creatorId), recipientId: String(sub._id), userId: creatorId.toString() }
        ).catch(err => logger.error(`Error sending story push to ${sub._id}:`, err));
      }
    }
  }

  async toggleStoryNotifications(userId: Types.ObjectId, creatorId: Types.ObjectId, enable: boolean): Promise<void> {
    if (enable) {
      await User.findByIdAndUpdate(userId, {
        $addToSet: { storyNotificationsFrom: creatorId }
      });
    } else {
      await User.findByIdAndUpdate(userId, {
        $pull: { storyNotificationsFrom: creatorId }
      });
    }
  }

  async getStories(userId: Types.ObjectId): Promise<IStoryGroup[]> {
    // Background task to archive expired stories
    storyRepository.archiveExpiredStories().catch(err => logger.error('Error auto-archiving stories:', err));

    const rawGroups = await filterPeople(String(userId), await storyRepository.getFeedStories(userId), g => String(g.userId));
    const targetUserIds = rawGroups.map(g => g.userId.toString());
    const onlineSet = new Set<string>();

    if (targetUserIds.length > 0) {
      try {
        const statusMap = await chatService.getOnlineStatuses(targetUserIds);
        for (const [uid, online] of statusMap) {
          if (online) onlineSet.add(uid);
        }
      } catch (err) {
        logger.warn('Failed to fetch online statuses for stories:', err);
      }
    }

    return rawGroups.map(group => {
      const stories = group.stories.map((s: any) => ({
        ...s,
        seenBy: undefined,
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
    const story = await storyRepository.findActiveStoryById(new Types.ObjectId(storyId));
    if (!story || !(await visibleAuthorIds(String(userId), [String(story.user)])).has(String(story.user))) {
      throw new NotFoundError('Story unavailable');
    }
    await storyRepository.markAsSeen(new Types.ObjectId(storyId), userId);
  }

  /**
   * Story replies and likes are first-class DM messages. The story is checked
   * server-side so expired, archived, deleted, or self-story interactions can
   * never create a chat message or push notification.
   */
  async sendStoryInteraction(
    storyId: string,
    senderId: Types.ObjectId,
    action: 'reply' | 'like',
    text?: string
  ) {
    const story = await storyRepository.findActiveStoryById(new Types.ObjectId(storyId));
    if (!story) throw new NotFoundError('Story is no longer available');
    if (story.user.toString() === senderId.toString()) {
      throw new AuthorizationError('You cannot reply to your own story');
    }

    const messageText = action === 'like' ? '❤️' : text?.trim();
    if (!messageText) throw new ValidationError('A story reply cannot be empty');

    return chatService.sendMessage(senderId, {
      recipientId: story.user.toString(),
      text: messageText,
      metadata: {
        shareType: 'story',
        shareTargetId: story._id.toString(),
        storyAction: action,
        storyPreviewUrl: story.thumbnailUrl || story.mediaUrl,
      },
    });
  }

  async deleteStory(storyId: string, userId: Types.ObjectId): Promise<void> {
    const story = await storyRepository.findStoryById(new Types.ObjectId(storyId));
    if (!story) throw new Error('Story not found');
    if (story.user.toString() !== userId.toString()) throw new Error('Unauthorized');

    story.isDeleted = true;
    await story.save();
  }

  async archiveStory(storyId: string, userId: Types.ObjectId): Promise<void> {
    const story = await storyRepository.findActiveStoryById(new Types.ObjectId(storyId));
    if (!story) throw new Error('Story not found or already archived/expired');
    if (story.user.toString() !== userId.toString()) throw new Error('Unauthorized');

    story.isArchived = true;
    await story.save();
  }

  async unarchiveStory(storyId: string, userId: Types.ObjectId): Promise<void> {
    const story = await storyRepository.findStoryById(new Types.ObjectId(storyId));
    if (!story) throw new Error('Story not found');
    if (story.user.toString() !== userId.toString()) throw new Error('Unauthorized');
    
    const isExpired = story.expiresAt <= new Date();
    if (!story.isArchived && !isExpired) {
      throw new Error('Story is already active');
    }

    story.isArchived = false;
    // Reset expiration to 24 hours from now to make it active again
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24);
    story.expiresAt = expiresAt;

    await story.save();
  }

  async getArchivedStories(userId: Types.ObjectId): Promise<IStory[]> {
    return storyRepository.getArchivedStoriesByUser(userId);
  }

  async checkUserHasStories(userId: string): Promise<boolean> {
    return storyRepository.hasActiveStories(new Types.ObjectId(userId));
  }
}

export const storyService = new StoryService();
