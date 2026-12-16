import { Types } from 'mongoose';
import { User } from '../auth/auth.schema';
import Post from '../posts/posts.schema';
import { languageTags, regionTags } from '../content-preferences/explore-choices';
import { isVideoReadyForPlayback } from '../posts/video-readiness';
import { NotFoundError } from '../../shared/errors/app-error';
import { RANKING_CONFIG } from './ranking.config';

function tagsFor(value: string | null | undefined, choices: Record<string, string[]>) {
  return new Set(value && Object.prototype.hasOwnProperty.call(choices, value) ? choices[value] : []);
}
const normal = (text: string) => text.normalize('NFKC').trim().toLowerCase();

// Explore is public discovery, with stricter eligibility than a followed feed.
// No GPS, creator address, inferred language or private media is used here.
export async function explore(viewer: Types.ObjectId) {
  const self = await User.findOne({ _id:viewer, deletedAt:null, suspendedAt:null, isEmailVerified:true })
    .select('blockedUsers interests contentPreferences dismissedSuggestions').lean();
  if (!self) throw new NotFoundError('Account unavailable');
  const prefs = self.contentPreferences;
  const regions = tagsFor(prefs?.exploreRegion, regionTags);
  const languages = tagsFor(prefs?.exploreLanguage, languageTags);
  const interests = new Set((self.interests ?? []).slice(0,20).map(normal));
  const keywords = (prefs?.filterKeywords ?? []).map(normal).filter(Boolean);
  const matches = [...new Set([...regions,...languages,...interests])];
  const base = {
    user: { $nin: [viewer, ...(self.blockedUsers ?? []), ...(self.dismissedSuggestions ?? [])] },
    isDeleted:false, visibility:'public' as const, notInterestedBy: { $ne:viewer },
    mediaProcessingStatus: { $in: ['ready','none',null] as const },
  };
  const select = 'user text hashtags views createdAt mediaType mediaProcessingStatus playbackUrl mediaUrl mediaThumbnail thumbnails.small thumbnails.medium media.thumbnails.small media.thumbnails.medium media.thumbnail media.url media.playbackUrl media.processingStatus';
  // Existing indexes support recency, popularity and tagged public posts.
  const [recent, popular, preferred] = await Promise.all([
    Post.find(base).select(select).sort({createdAt:-1}).limit(75).lean(),
    Post.find(base).select(select).sort({views:-1,_id:-1}).limit(45).lean(),
    matches.length ? Post.find({...base, hashtags:{$in:matches}}).select(select).sort({createdAt:-1}).limit(30).lean() : [],
  ]);
  const pool = [...new Map([...recent, ...popular, ...preferred].map(post => [String(post._id),post])).values()];
  const people = await User.find({
    _id:{$in:pool.map(post => post.user)}, deletedAt:null, suspendedAt:null, isEmailVerified:true,
    'privacy.profileDiscovery':{$ne:false}, 'privacy.privateAccount':{$ne:true}, blockedUsers:{$ne:viewer},
  }).select('_id username').lean();
  const allowed = new Map(people.map(person => [String(person._id), person.username]));
  const exposure = new Map<string,number>();
  const ranked = pool.flatMap(post => {
    const authorId = String(post.user);
    const username = allowed.get(authorId);
    if (!username || !isVideoReadyForPlayback(post)) return [];
    const media = post.media?.[0];
    if (media?.processingStatus && !['ready','none'].includes(media.processingStatus)) return [];
    if (post.mediaType === 'video' && !(post.playbackUrl || media?.playbackUrl ||
        (post.mediaProcessingStatus !== 'ready' && (post.mediaUrl || media?.url)))) return [];
    const text = post.text ?? '';
    const tags = (post.hashtags ?? []).map(normal);
    const haystack = normal([username,text,...tags].join(' '));
    if (keywords.some(word=>haystack.includes(word))) return [];
    // Keep full-size legacy photos and video sources off the grid. The
    // original remains accessible when a viewer explicitly opens the post.
    const sources = [post.mediaUrl,post.playbackUrl,media?.url,media?.playbackUrl];
    const thumbnail = [media?.thumbnails?.small,post.thumbnails?.small,media?.thumbnails?.medium,
      post.thumbnails?.medium,media?.thumbnail,post.mediaThumbnail]
      .find(url => !!url && !sources.includes(url) && !/\.(m3u8|mp4|mov|webm)(?:[?#]|$)/i.test(url));
    if (!thumbnail && !text.trim() && !sources.some(Boolean)) return [];
    const match = (choices: Set<string>) => Number(tags.some(tag => choices.has(tag)));
    const relevance = match(interests) + match(regions) + match(languages);
    exposure.set(authorId, (exposure.get(authorId) ?? 0) + Math.max(0, post.views ?? 0));
    return [{ id:String(post._id), authorId, username, thumbnail, text:Array.from(text).slice(0,80).join(''),
      relevance, time:new Date(post.createdAt).getTime() }];
  });
  const emerging = (id: string) => (exposure.get(id) ?? 0) < RANKING_CONFIG.exploration.coldStartThreshold;
  ranked.sort((a,b) => b.relevance - a.relevance || b.time - a.time || b.id.localeCompare(a.id));
  const seen = new Set<string>();
  const distinct = ranked.filter(row => !seen.has(row.authorId) && seen.add(row.authorId));
  // Reserve every fourth opportunity for a less-exposed creator. Promoting
  // within a relevance band avoids displacing a better explicit match.
  const items: Array<{
    _id: string; authorId: string; username: string; text: string;
    thumbnail?: string | null; emerging?: boolean;
  }> = [];
  while (distinct.length && items.length < 16) {
    const slot: number = items.length % 4 === 0
      ? distinct.findIndex(row => row.relevance === distinct[0].relevance && emerging(row.authorId)) : 0;
    const [row] = distinct.splice(Math.max(0,slot),1);
    items.push({ _id:row.id, authorId:row.authorId, username:row.username, text:row.text, thumbnail:row.thumbnail,
      ...(emerging(row.authorId) && {emerging:true}) });
  }
  return { items };
}
