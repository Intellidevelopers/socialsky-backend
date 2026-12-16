import test from 'node:test';
import assert from 'node:assert/strict';
import ffmpeg from 'fluent-ffmpeg';
import mongoose, { Types } from 'mongoose';
import * as settings from '../../account-settings/audience';
import Post from '../posts.schema';
import { postRepository } from '../posts.repository';
import { normalizeMediaDuration } from '../../../shared/utils/media-duration';
import { getVideoDuration } from '../../../shared/services/video.service';
import { cacheService } from '../../../shared/services/cache.service';
import * as videoService from '../../../shared/services/video.service';
import { storageService } from '../../../shared/services/storage.service';
import { queueService } from '../../../shared/queues/queue.service';
import { hashtagService } from '../../hashtags/hashtag.service';
import { followRepository } from '../../follow/follow.repository';
import { SocketService } from '../../../shared/services/socket.service';
import { postService } from '../posts.service';

test('duration normalization keeps finite nonnegative values and drops bad metadata', () => {
  for (const value of [NaN, Infinity, -Infinity, -1, 'N/A', '', ' ', null, undefined, {}, true]) {
    assert.equal(normalizeMediaDuration(value), null, String(value));
  }
  assert.equal(normalizeMediaDuration(0), 0);
  assert.equal(normalizeMediaDuration(12.75), 12.75);
  assert.equal(normalizeMediaDuration('12.75'), 12.75);
});

test('video probing rejects an unavailable or nonfinite duration', async () => {
  const original = ffmpeg.prototype.ffprobe;
  let duration: unknown = 'N/A';
  try {
    (ffmpeg.prototype as any).ffprobe = function (callback: Function) {
      callback(null, { format: { duration } });
    };
    await assert.rejects(getVideoDuration(Buffer.from('video')), /Could not determine video duration/);
    duration = NaN;
    await assert.rejects(getVideoDuration(Buffer.from('video')), /Could not determine video duration/);
    duration = 12.6;
    assert.equal(await getVideoDuration(Buffer.from('video')), 13);
  } finally {
    ffmpeg.prototype.ffprobe = original;
  }
});

test('a post with unavailable duration remains valid to save', async () => {
  const duration = normalizeMediaDuration(NaN);
  const post = new Post({
    user: new Types.ObjectId(),
    mediaType: 'video',
    mediaDuration: duration,
    media: [{ url: 'https://example.com/video.mp4', duration }],
  });
  await post.validate();
  assert.equal(post.media[0].duration, null);
});

test('video submission queues one job without probing, cutting, deriving or broadcasting on HTTP', async () => {
  const stubs: Array<[any, string, any]> = [];
  const replace = (target: any, key: string, value: any) => {
    stubs.push([target, key, target[key]]);
    target[key] = value;
  };
  let saved: any;
  let queued = false;
  try {
    const unexpected = () => assert.fail('HTTP must not process or broadcast video');
    replace(settings, 'defaultAudience', async () => 'private');
    replace(mongoose.connection, 'transaction', (fn: Function) => fn({}));
    replace(ffmpeg.prototype, 'ffprobe', unexpected);
    replace(videoService, 'extractVideoThumbnail', unexpected);
    replace(storageService, 'uploadFile', async (key: string) => ({ key, url: `https://example.com/${key}`, cacheControl: '' }));
    replace(storageService, 'publicUrl', (key: string) => `https://example.com/${key}`);
    replace(hashtagService, 'syncText', async () => []);
    replace(postRepository, 'create', async (payload: any) => {
      saved = new Post(payload);
      await saved.validate();
      return saved;
    });
    replace(postRepository, 'findById', async () => saved);
    replace(queueService, 'enqueueVideoProcessing', async () => { queued = true; });
    replace(cacheService, 'bumpNamespaceVersion', async () => '1');
    replace(followRepository, 'getFollowerIds', async () => []);
    replace(SocketService, 'emitToAll', unexpected);

    await postService.createPost(new Types.ObjectId(), { mediaType: 'video' }, [{
      originalname: 'video.mp4', mimetype: 'video/mp4', buffer: Buffer.from('video'),
    } as Express.Multer.File]);

    assert.equal(saved.visibility, 'private');
    assert.equal(saved.media[0].duration, null);
    assert.equal(saved.mediaDuration, null);
    assert.equal(saved.media[0].thumbnail, null);
    assert.equal(saved.mediaProcessingStatus, 'queued');
    assert.ok(saved.processingDeadlineAt > new Date());
    assert.equal(queued, true);
  } finally {
    for (const [target, key, original] of stubs.reverse()) target[key] = original;
  }
});

test('HLS completion preserves a known duration when probe metadata is invalid', async () => {
  const originalFind = Post.findById;
  const originalUpdate = Post.findOneAndUpdate;
  const originalDel = cacheService.del;
  let saved: any;
  try {
    (Post as any).findById = async () => ({ mediaUrl: 'original.mp4', mediaDuration: 14, media: [{ url: 'original.mp4', duration: 14 }] });
    (Post as any).findOneAndUpdate = (_filter: unknown, update: any) => {
      saved = update.$set;
      return { populate: async () => null };
    };
    (cacheService as any).del = async () => undefined;
    await postRepository.applyVideoProcessingResult(new Types.ObjectId().toString(), {
      playbackUrl: 'playlist.m3u8', playbackKey: 'playlist.m3u8', thumbnailUrl: null,
      duration: NaN, variants: [], previewUrl: null,
    });
    assert.equal(saved.mediaDuration, 14);
    assert.equal(saved['media.0.duration'], 14);
  } finally {
    (Post as any).findById = originalFind;
    (Post as any).findOneAndUpdate = originalUpdate;
    (cacheService as any).del = originalDel;
  }
});
