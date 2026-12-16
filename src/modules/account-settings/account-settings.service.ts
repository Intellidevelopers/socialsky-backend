import { postThumbnail } from '../posts/post-thumbnail';
import { z } from 'zod';
import { Types } from 'mongoose';
import { User } from '../auth/auth.schema';
import { Wallet, WalletTransaction } from '../wallet/wallet.schema';
import { AdvertiserAccount } from '../ads/advertiser/advertiser.schema';
import { AdCampaign } from '../ads/campaigns/campaigns.schema';
import Post from '../posts/posts.schema';
import { NotFoundError, ValidationError } from '../../shared/errors/app-error';

const limit = 20;

function before(cursor?: unknown) {
  if (cursor === undefined) return {};
  if (typeof cursor !== 'string' || !/^[a-f\d]{24}$/i.test(cursor)) throw new ValidationError('Invalid page');
  return { _id: { $lt: new Types.ObjectId(cursor) } };
}

function page<T extends { _id: unknown }>(rows: T[]) {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? String(items[limit - 1]._id) : null };
}

// Project only settings data. Do not send devices, history, contacts or account secrets.
export async function accountDetails(id: string) {
  const user = await User.findOne({ _id: id, deletedAt: null },
    'username fullName email isEmailVerified createdAt profilePhoto location locationListed').lean();
  if (!user) throw new NotFoundError('Account unavailable');
  const location = user.location;
  const locationLabel = typeof location === 'string' ? location :
    [location?.city, location?.state, location?.country].filter(Boolean).join(', ');
  const { _id, username, fullName, email, isEmailVerified, createdAt, profilePhoto } = user;
  return { id: String(_id), username, fullName, email, isEmailVerified, createdAt, profilePhoto, locationLabel, locationListed: user.locationListed === true };
}

const place = z.string().trim().min(1).max(100);
const profileLocation = z.object({ country: place, state: place, city: place.optional() }).strict();

export async function listLocation(id: string, input: unknown) {
  const location = profileLocation.safeParse(input);
  if (!location.success) throw new ValidationError('Enter a country and region, and optionally a city');
  const result = await User.updateOne({ _id: id, deletedAt: null }, {
    $set: { location: location.data, locationListed: true },
  }, { runValidators: true });
  if (!result.matchedCount) throw new NotFoundError('Account unavailable');
  const { city, state, country } = location.data;
  return { locationLabel: [city, state, country].filter(Boolean).join(', ') };
}

export async function clearLocation(id: string) {
  const result = await User.updateOne({ _id: id, deletedAt: null }, { $unset: { location: 1, locationListed: 1 } });
  if (!result.matchedCount) throw new NotFoundError('Account unavailable');
  return { locationLabel: '' };
}

// Do not hydrate the feed, download media or expose upload details on a management page.
export async function managedPosts(user: string, cursor?: unknown) {
  const rows = await Post.find({ user, isDeleted: false, ...before(cursor) })
    .select('text visibility allowComments mediaType createdAt mediaProcessingStatus mediaThumbnail thumbnails media.thumbnails media.thumbnail media.url mediaUrl')
    .sort({ _id: -1 }).limit(limit + 1).lean();
  return page(rows.map(row => ({ _id: row._id, mediaType: row.mediaType, createdAt: row.createdAt,
    mediaProcessingStatus: row.mediaProcessingStatus, allowComments: row.allowComments, visibility: row.visibility,
    thumbnail: postThumbnail(row), text: row.text?.slice(0, 140) || '' })));
}

export async function balance(user: string, cursor?: unknown) {
  const filter = before(cursor);
  const [wallet, rows] = await Promise.all([
    Wallet.findOne({ user }).select('-_id balance totalEarned totalSpent').lean(),
    WalletTransaction.find({ user, ...filter }).select('type amount balanceAfter createdAt')
      .sort({ _id: -1 }).limit(limit + 1).lean(),
  ]);
  return { wallet, ...page(rows) };
}

export async function advertising(userId: string, cursor?: unknown) {
  const filter = before(cursor);
  const advertiser = await AdvertiserAccount.findOne({ userId }).select('businessName status verificationStatus').lean();
  if (!advertiser) return { advertiser: null, items: [], nextCursor: null };
  const rows = await AdCampaign.find({ advertiserId: advertiser._id, ...filter })
    .select('name objective status reviewStatus createdAt')
    .sort({ _id: -1 }).limit(limit + 1).lean();
  return { advertiser, ...page(rows) };
}
