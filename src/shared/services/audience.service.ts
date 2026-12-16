import { Types } from 'mongoose';
import { User } from '../../modules/auth/auth.schema';
import { Follow } from '../../modules/follow/follow.schema';
import Post from '../../modules/posts/posts.schema';
import { isVideoReadyForPlayback } from '../../modules/posts/video-readiness';
import { NotFoundError } from '../errors/app-error';

export const idOf = (row: any): string => String(row?._id ?? (typeof row?.id === 'string' ? row.id : row) ?? '');
const validIds = (ids: string[]) => [...new Set(ids.filter(id => /^[a-f\d]{24}$/i.test(id)))];

// Check live relationships at delivery, including cached pages. Batch by page.
async function audience(viewer: string | undefined, input: string[], discover = false, includeFollowers = false) {
  const ids = validIds(input);
  const visible = new Set<string>();
  const followers = new Set<string>();
  const followed = new Set<string>();
  if (!ids.length || (viewer && !Types.ObjectId.isValid(viewer))) return { visible, followed, followers };
  const users = await User.find({ _id: { $in: viewer ? [...ids, viewer] : ids },
    deletedAt: null, suspendedAt: null, isEmailVerified: true })
    .select('_id blockedUsers privacy.privateAccount privacy.profileDiscovery').lean();
  const self = users.find(row => String(row._id) === viewer);
  if (viewer && !self) return { visible, followed, followers };
  const blocked = new Set(self?.blockedUsers?.map(String));
  if (viewer) {
    const outgoing = { follower: viewer, following: { $in: ids } };
    const edges = await Follow.find(includeFollowers
      ? { $or: [outgoing, { following: viewer, follower: { $in: ids } }] }
      : outgoing).select('following follower').lean();
    for (const row of edges) {
      if (String(row.follower) === viewer) followed.add(String(row.following));
      if (String(row.following) === viewer) followers.add(String(row.follower));
    }
  }
  for (const row of users) {
    const id = String(row._id);
    if (id !== viewer) {
      if (blocked.has(id) || (viewer && row.blockedUsers?.some(other => String(other) === viewer))) continue;
      if (row.privacy?.privateAccount && !followed.has(id)) continue;
      if (discover && row.privacy?.profileDiscovery === false) continue;
    }
    visible.add(id);
  }
  return { visible, followed, followers };
}

export async function visibleAuthorIds(viewer: string | undefined, ids: string[], discover = false) {
  return (await audience(viewer, ids, discover)).visible;
}

export async function canMessage(viewer: string, peer: string) {
  return !!viewer && !!peer && viewer !== peer && (await visibleAuthorIds(viewer, [peer])).has(peer);
}

export async function filterPeople<T>(viewer: string | undefined, rows: T[], getId: (row: T) => string = idOf, discover = false) {
  const visible = await visibleAuthorIds(viewer, rows.map(getId), discover);
  return rows.filter(row => visible.has(getId(row)));
}

export async function visiblePostIds(viewer: string | undefined, input: string[]) {
  const ids = validIds(input);
  const allowed = new Set<string>();
  if (!ids.length) return allowed;
  const posts = await Post.find({ _id: { $in: ids }, isDeleted: false })
    .select('user visibility mediaType mediaProcessingStatus mediaUrl playbackUrl media.processingStatus media.url media.playbackUrl').lean();
  return (await visibleFeedPosts(viewer, posts, false)).allowed;
}

// Call only with freshly fetched, non-deleted rows. Feed delivery uses the same
// live relationship snapshot for visibility, mutual feeds and button states.
export async function visibleFeedPosts(viewer: string | undefined, posts: { _id: unknown; user: unknown; visibility?: string }[], includeFollowers = true) {
  const allowed = new Set<string>();
  const { visible, followed, followers } = await audience(viewer, posts.map(post => String(post.user)), false, includeFollowers);
  for (const post of posts) {
    const owner = String(post.user);
    if (!visible.has(owner) || !isVideoReadyForPlayback(post)) continue;
    if (viewer === owner || post.visibility === 'public' || (post.visibility === 'friends' && followed.has(owner))) {
      allowed.add(String(post._id));
    }
  }
  return { allowed, followed, followers };
}

export async function filterVisiblePosts<T>(viewer: string | undefined, posts: T[]): Promise<T[]> {
  const ids = await visiblePostIds(viewer, posts.map(idOf));
  return posts.filter(post => ids.has(idOf(post)));
}

export async function requireVisiblePost(viewer: string, id: string) {
  if (!(await visiblePostIds(viewer, [id])).has(id)) throw new NotFoundError('Post unavailable');
}
