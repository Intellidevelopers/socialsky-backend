import { Types } from 'mongoose';
import { Story } from './story.schema';
import { IStory } from './story.interface';
import { Follow } from '../follow/follow.schema';

const USER_SELECT = '_id username fullName profilePhoto';

export class StoryRepository {
  // The caller checks current author visibility. Match the active tray's
  // follow requirement too, and bind a mention to the intended account.
  async canOpenNotification(storyId: string, author: string, viewer: string, mention: boolean) {
    if (![storyId, author, viewer].every(id => Types.ObjectId.isValid(id))) return false;
    const [active, follows] = await Promise.all([
      Story.exists({
        _id: storyId, user: author, isArchived: false, isDeleted: false, expiresAt: { $gt: new Date() },
        ...(mention && { mentions: viewer }),
      }),
      Follow.exists({ follower: viewer, following: author }),
    ]);
    return !!active && !!follows;
  }

  async createStory(data: Partial<IStory>): Promise<IStory> {
    const story = new Story(data);
    return story.save();
  }

  async findStoryById(storyId: Types.ObjectId): Promise<IStory | null> {
    return Story.findOne({ _id: storyId, isDeleted: false });
  }

  async findActiveStoryById(storyId: Types.ObjectId): Promise<IStory | null> {
    const now = new Date();
    return Story.findOne({ 
      _id: storyId, 
      isDeleted: false, 
      expiresAt: { $gt: now }, 
      isArchived: false 
    });
  }

  async markAsSeen(storyId: Types.ObjectId, userId: Types.ObjectId): Promise<void> {
    await Story.updateOne(
      { 
        _id: storyId,
        user: { $ne: userId } // Don't count author's own view
      },
      { $addToSet: { seenBy: userId } }
    );
  }

  async getActiveStoriesByUser(userId: Types.ObjectId): Promise<IStory[]> {
    const now = new Date();
    return Story.find({
      user: userId,
      isDeleted: false,
      isArchived: false,
      expiresAt: { $gt: now }
    }).sort({ createdAt: 1 }).lean();
  }

  async getArchivedStoriesByUser(userId: Types.ObjectId): Promise<IStory[]> {
    const now = new Date();
    return Story.find({
      user: userId,
      isDeleted: false,
      $or: [
        { isArchived: true },
        { expiresAt: { $lte: now } }
      ]
    }).sort({ createdAt: -1 }).lean();
  }

  async getFeedStories(userId: Types.ObjectId): Promise<any[]> {
    // 1. Get users the current user follows
    const following = await Follow.find({ follower: userId }).select('following');
    const followingIds = following.map(f => f.following);
    
    // Add current user to see their own stories too
    const userIds = [...followingIds, userId].map(id => new Types.ObjectId(id.toString()));

    // 2. Aggregate stories grouped by user
    // We use a fresh Date() and also filter in the group stage to be extra safe
    const now = new Date();

    return Story.aggregate([
      {
        $match: {
          user: { $in: userIds },
          isDeleted: false,
          isArchived: false,
          expiresAt: { $gt: now }
        }
      },
      { $sort: { createdAt: 1 } },
      {
        $group: {
          _id: '$user',
          stories: { $push: '$$ROOT' },
          latestStoryAt: { $max: '$createdAt' }
        }
      },
      { $sort: { latestStoryAt: -1 } },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'user'
        }
      },
      { $unwind: '$user' },
      {
        $project: {
          _id: 0,
          userId: '$_id',
          username: '$user.username',
          fullName: '$user.fullName',
          profilePhoto: '$user.profilePhoto',
          stories: {
            $filter: {
              input: '$stories',
              as: 'story',
              cond: { $gt: ['$$story.expiresAt', now] }
            }
          },
          latestStoryAt: 1
        }
      },
      // Only return groups that still have stories after filtering
      {
        $match: {
          'stories.0': { $exists: true }
        }
      }
    ]);
  }

  async hasActiveStories(userId: Types.ObjectId): Promise<boolean> {
    const now = new Date();
    const count = await Story.countDocuments({
      user: userId,
      isDeleted: false,
      isArchived: false,
      expiresAt: { $gt: now }
    });
    return count > 0;
  }

  async archiveExpiredStories(): Promise<void> {
    const now = new Date();
    await Story.updateMany(
      {
        isArchived: false,
        isDeleted: false,
        expiresAt: { $lte: now }
      },
      {
        $set: { isArchived: true }
      }
    );
  }
}

export const storyRepository = new StoryRepository();
