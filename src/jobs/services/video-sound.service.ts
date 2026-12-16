import { ClientSession, Types } from 'mongoose';
import Post from '../../modules/posts/posts.schema';
import type { ISound } from '../../modules/sounds/sound.interface';
import { Sound } from '../../modules/sounds/sound.schema';
import { soundService } from '../../modules/sounds/sound.service';
import { AuthorizationError } from '../../shared/errors/app-error';
import { InvalidVideoError } from '../../shared/services/hls.service';
import type { VideoProcessingPayload } from '../types/job.types';

export async function allowedSoundUrl(sound: ISound | null | undefined, owner: Types.ObjectId, session?: ClientSession) {
  if (!sound?.audioUrl?.startsWith('https://') || !URL.canParse(sound.audioUrl)) return null;
  try {
    await soundService.assertCanUseSound(sound, owner, session);
    return sound.audioUrl;
  } catch (error) {
    if (error instanceof AuthorizationError) return null;
    throw error;
  }
}

// Read the raw reference. Post's normal populate hook turns deleted sounds
// into null, which would silently publish a different mix on a legacy retry.
export async function checkVideoSound(payload: VideoProcessingPayload, session?: ClientSession) {
  const user = new Types.ObjectId(payload.userId);
  const post = await Post.collection.findOne(
    { _id: new Types.ObjectId(payload.postId), user },
    { projection: { sound: 1 }, session }
  );
  const id = post?.sound ? String(post.sound) : null;
  if (!post || (payload.soundId !== undefined && payload.soundId !== id)) {
    throw new InvalidVideoError('The selected soundtrack changed');
  }
  if (!id && payload.soundUrl == null) return null;
  const sound = id && Types.ObjectId.isValid(id)
    ? await Sound.findById(id).select('source owner originalPost audioUrl').session(session ?? null)
    : null;
  if (!payload.soundUrl || await allowedSoundUrl(sound, user, session) !== payload.soundUrl) {
    throw new InvalidVideoError('The selected soundtrack is unavailable');
  }
  return id;
}
