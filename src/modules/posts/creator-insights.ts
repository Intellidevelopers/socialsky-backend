import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { AuthenticationError, ValidationError } from '../../shared/errors/app-error';
import { User } from '../auth/auth.schema';
import { WatchHistoryItem } from '../watch-history/watch-history.schema';
import Post from './posts.schema';

const limit = 50;
const minimumAudience = 10;
type Format = 'image' | 'video' | 'text';
type Summary = { posts: number; views: number; likes: number; comments: number };
const zero = (): Summary => ({ posts:0, views:0, likes:0, comments:0 });

export async function creatorInsights(req: Request, res: Response) {
  const id = (req as any).user?.id;
  if (!id || !Types.ObjectId.isValid(id)) throw new AuthenticationError();
  if (Object.keys(req.query).length) throw new ValidationError('Insights do not accept filters');
  const owner = new Types.ObjectId(id);
  res.set('Cache-Control', 'private, no-store');

  // Only compact per-post counters enter application memory. Grouping by
  // format in the app keeps the selected IDs available for a single audience query.
  const rows = await Post.aggregate<Omit<Summary, "posts"> & { _id: Types.ObjectId; mediaType: Format }>([
    { $match: {
      user:owner, isDeleted:false, visibility:'public', mediaType: { $in:['video','image','text'] },
      mediaProcessingStatus:{ $in:[null,'none','ready'] },
    } },
    { $sort: { _id:-1 } },
    { $limit:limit },
    { $project: {
      mediaType:1,
      views: { $ifNull:['$views',0] },
      likes: { $size:{ $setUnion:[{ $ifNull:['$likes',[]] },[]] } },
      comments: { $size:{ $filter:{ input:{ $ifNull:['$comments',[]] }, as:'c',
        cond:{ $ne:['$$c.isDeleted',true] } } } },
    } },
  ]).option({ maxTimeMS:2500 });
  const totals = zero();
  const formats = { video:zero(), image:zero(), text:zero() };
  for (const row of rows) {
    for (const metric of [totals, formats[row.mediaType]]) {
      metric.posts++;
      metric.views += row.views;
      metric.likes += row.likes;
      metric.comments += row.comments;
    }
  }

  // A watch record and a view are different signals. Count retained history
  // across the whole sample once per eligible viewer. Never return small
  // buckets or break audience down by post, account, or demographic.
  let audience: { viewers: number } | null = null;
  if (rows.length) {
    const account = await User.findOne({ _id:owner, deletedAt:null, suspendedAt:null }).select('blockedUsers').lean();
    if (!account) throw new AuthenticationError();
    const [result] = await WatchHistoryItem.aggregate<{ viewers:number }>([
      { $match: { postId: { $in:rows.map(row => row._id) }, userId:{ $nin:[owner,...(account.blockedUsers ?? [])] } } },
      { $group: { _id:'$userId' } },
      { $lookup: {
        from:User.collection.name, localField:'_id', foreignField:'_id', as:'viewer',
        pipeline:[
          { $match:{ isEmailVerified:true, deletedAt:null, suspendedAt:null, blockedUsers:{ $ne:owner } } },
          { $project:{ _id:1 } },
        ],
      } },
      { $match:{ 'viewer.0':{ $exists:true } } },
      { $count:'viewers' },
    ]).option({ maxTimeMS:3000, allowDiskUse:false });
    if (result?.viewers >= minimumAudience) audience = { viewers:result.viewers };
  }
  res.json({ status:'success', data:{ limit, totals, formats, minimumAudience, audience } });
}
