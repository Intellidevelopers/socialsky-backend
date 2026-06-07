import { Types } from 'mongoose';
import { Story } from './story.schema';
import { IStory } from './story.interface';
import { Follow } from '../follow/follow.schema';

const USER_SELECT = '_id username fullName profilePhoto';

export class StoryRepository {
  async createStory(data: Partial<IStory>): Promise<IStory> {
    const story = new Story(data);
    return story.save();
  }

  async findStoryById(storyId: Types.ObjectId): Promise<IStory | null> {
    return Story.findOne({ _id: storyId, isDeleted: false });
  }

  async findActiveStoryById(storyId: Types.ObjectId): Promise<IStory | null> {
    return Story.findOne({ _id: storyId, isDeleted: false, expiresAt: { $gt: new Date() }, isArchived: false });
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
    return Story.find({
      user: userId,
      isDeleted: false,
      isArchived: false,
      expiresAt: { $gt: new Date() }
    }).sort({ createdAt: 1 }).lean();
  }

  async getArchivedStoriesByUser(userId: Types.ObjectId): Promise<IStory[]> {
    return Story.find({
      user: userId,
      isDeleted: false,
      $or: [
        { isArchived: true },
        { expiresAt: { $lte: new Date() } }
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
    return Story.aggregate([
      {
        $match: {
          user: { $in: userIds },
          isDeleted: false,
          isArchived: false,
          expiresAt: { $gt: new Date() }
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
          stories: 1,
          latestStoryAt: 1
        }
      }
    ]);
  }

  async hasActiveStories(userId: Types.ObjectId): Promise<boolean> {
    const count = await Story.countDocuments({
      user: userId,
      isDeleted: false,
      isArchived: false,
      expiresAt: { $gt: new Date() }
    });
    return count > 0;
  }
}

export const storyRepository = new StoryRepository();
