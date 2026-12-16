import { VideoEdit, MAX_INPUT_MS, validVideoEdit } from '../../modules/posts/video-edit';
import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { env } from '../../config/env';
import { storageService } from './storage.service';
import { VIDEO_SECONDS, VIDEO_BYTES as MAX_BYTES } from './media-ingress';
import logger from '../logger';

export interface HlsProcessingResult {
  playbackUrl: string;
  playbackKey: string;
  originalSoundUrl?: string;
  thumbnailUrl: string | null;
  duration: number | null;
  variants: Array<{ resolution: string; bandwidth: number; url: string }>;
  previewUrl: string | null;
}

export type DeliveryProfile = 'standard' | 'trial';
export interface HlsProcessingOptions {
  videoEdit?: VideoEdit;
  profile?: DeliveryProfile;
  publicCacheEligible?: () => Promise<boolean>;
  onEncodeCpu?: (seconds: number) => void;
  soundUrl?: string | null;
  soundVolume?: number;
  originalAudioVolume?: number;
  textOverlays?: unknown[];
  contentType?: string;
  signal?: AbortSignal;
}

type Stream = {
  codec_type: string;
  codec_name: string;
  width?: number;
  height?: number;
  duration?: string;
  nb_read_packets?: string;
  disposition?: { attached_pic?: number };
  side_data_list?: Array<{ rotation?: number }>;
};
type Probe = {
  streams: Stream[];
  format: { format_name: string; duration?: string; tags?: { major_brand?: string } };
};
type Rendition = { name: string; width: number; height: number; bandwidth: number };
type Audio = { hasAudio: boolean; input: string[]; mapping: string[] };

export class InvalidVideoError extends Error {}

const execute = promisify(execFile);
const presets: [string, number, number, number][] = [
  ['2160p', 3840, 2160, 20000000],
  ['1440p', 2560, 1440, 12000000],
  ['1080p', 1920, 1080, 8000000],
  ['720p', 1280, 720, 5000000],
  ['480p', 854, 480, 2500000],
  ['360p', 640, 360, 1200000],
  ['240p', 426, 240, 600000],
];

// Fetch once per job. FFmpeg only reads local files, so retries or multiple
// renditions can't see different versions of the object or log a signed URL.
async function localInput(url: string, target: string, signal?: AbortSignal) {
  if (path.isAbsolute(url)) {
    if ((await fs.stat(url)).size > MAX_BYTES) throw new InvalidVideoError('Media exceeds 100 MiB');
    return url;
  }
  if (!url.startsWith('https://')) throw new InvalidVideoError('Expected HTTPS media');
  const timeout = AbortSignal.timeout(120_000);
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok || !response.body) throw new Error(`Media read failed (${response.status})`);
  if (Number(response.headers.get('content-length')) > MAX_BYTES) {
    await response.body.cancel();
    throw new InvalidVideoError('Media exceeds 100 MiB');
  }

  async function* limited() {
    let size = 0;
    for await (const chunk of response.body!) {
      size += chunk.byteLength;
      if (size > MAX_BYTES) throw new InvalidVideoError('Media exceeds 100 MiB');
      yield chunk;
    }
  }
  await pipeline(limited(), createWriteStream(target), { signal });
  return target;
}

const probe = async (file: string, variant: boolean, signal?: AbortSignal): Promise<Probe> => {
  const { stdout } = await execute(env.HLS.FFPROBE_PATH || 'ffprobe', [
    '-v', 'error', '-protocol_whitelist', 'file',
    ...(variant ? ['-count_packets'] : ['-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,avi,matroska,webm']),
    '-show_streams', '-show_format', '-of', 'json', file,
  ], { windowsHide: true, timeout: 60_000, signal });
  return JSON.parse(stdout);
};

const run = async (cwd: string, args: string[], signal?: AbortSignal, cpu?: (seconds: number) => void) => {
  const { stderr } = await execute(env.HLS.FFMPEG_PATH || 'ffmpeg', [
    '-nostdin', '-hide_banner', ...(cpu ? ['-v', 'info', '-benchmark', '-nostats'] : ['-v', 'error']), '-xerror', '-y', '-protocol_whitelist', 'file', ...args,
  ], { cwd, windowsHide: true, timeout: 300_000, signal });
  const sample = cpu && stderr.match(/utime=([\d.]+)s stime=([\d.]+)s/);
  if (sample && cpu) cpu(Number(sample[1]) + Number(sample[2]));
};

function sourceMetadata(info: Probe, declared?: string, edit?: VideoEdit) {
  const video = info.streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  if (!video?.width || !video.height) throw new InvalidVideoError('Missing video stream');
  const container = info.format.format_name.split(',')[0];
  const mime = container === 'mov'
    ? (info.format.tags?.major_brand?.trim() === 'qt' ? 'video/quicktime' : 'video/mp4')
    : container === 'avi' ? 'video/x-msvideo' : container === 'matroska' ? 'video/webm' : undefined;
  if (!mime || (declared && declared !== mime)) throw new InvalidVideoError('Video type mismatch');

  const inputDuration = Number(info.format.duration);
  const maxInput = edit ? MAX_INPUT_MS / 1000 : VIDEO_SECONDS;
  if (!Number.isFinite(inputDuration) || inputDuration <= 0 || inputDuration > maxInput ||
    info.streams.some(stream => Number(stream.duration) > maxInput)) {
    throw new InvalidVideoError('A video must be at most ' + maxInput + ' seconds');
  }
  if (edit && (!validVideoEdit(edit) || edit.endMs > Math.round(inputDuration * 1000) ||
    (Number(video.duration) > 0 && edit.endMs > Math.round(Number(video.duration) * 1000) + 50))) {
    throw new InvalidVideoError('Selected clip is outside the video');
  }
  const duration = edit ? (edit.endMs - edit.startMs) / 1000 : inputDuration;
  const rotation = video.side_data_list?.find(item => item.rotation != null)?.rotation || 0;
  const portraitRotation = Math.abs(rotation) % 180 === 90;
  return {
    duration,
    width: portraitRotation ? video.height : video.width,
    height: portraitRotation ? video.width : video.height,
    originalAudio: info.streams.some(stream => stream.codec_type === 'audio'),
  };
}

const trialRates: Record<string, number> = { '720p': 3500000, '480p': 1500000, '360p': 800000, '240p': 400000 };
function renditions(width: number, height: number, trial: boolean) {
  const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
  const longEdge = Math.max(width, height);
  const bandwidth = presets.find(([, w]) => longEdge >= w)?.[3] ?? 600000;
  const output: Rendition[] = [{ name: 'source', width: even(width), height: even(height), bandwidth }];
  for (const [name, long, short, bandwidth] of presets) {
    if (trial ? !trialRates[name] : !env.HLS.RENDITIONS.includes(name)) continue;
    const scale = Math.min(long / longEdge, short / Math.min(width, height));
    if (scale >= 1) continue;
    const w = even(scale * width);
    const h = even(scale * height);
    if (!output.some(item => item.width === w && item.height === h)) {
      output.push({ name, width: w, height: h, bandwidth: trial ? trialRates[name] : bandwidth });
    }
  }
  return output;
}

async function audioMapping(
  dir: string, originalAudio: boolean, duration: number, options: HlsProcessingOptions
): Promise<Audio> {
  const original = options.originalAudioVolume ?? 1;
  const music = options.soundVolume ?? 1;
  if (![original, music].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
    throw new InvalidVideoError('Invalid audio volume');
  }
  const useOriginal = originalAudio && original > 0;
  if (!options.soundUrl || music === 0) {
    return useOriginal
      ? { hasAudio: true, input: [], mapping: ['-map', '0:a:0', '-af', `volume=${original}`] }
      : { hasAudio: false, input: [], mapping: ['-an'] };
  }
  const track = await localInput(options.soundUrl, path.join(dir, 'music'), options.signal);
  const selected = `[1:a:0]atrim=duration=${duration},asetpts=PTS-STARTPTS,volume=${music}`;
  const filter = useOriginal
    ? `${selected}[song];[0:a:0]volume=${original}[orig];[orig][song]amix=inputs=2:duration=longest:normalize=0[aout]`
    : `${selected}[aout]`;
  return {
    hasAudio: true,
    input: ['-protocol_whitelist', 'file', '-format_whitelist', 'aac,mp3,mov,mp4,m4a,3gp,3g2,mj2,ogg,wav,flac,matroska,webm', '-stream_loop', '-1', '-i', track],
    mapping: ['-filter_complex', filter, '-map', '[aout]'],
  };
}

// This parser is deliberately limited to our flat, numbered fMP4 VOD output.
// A bad reference must abort the entire generation before the first upload.
export async function validateVariant(dir: string, name: string) {
  const playlist = await fs.readFile(path.join(dir, name + '.m3u8'), 'utf8');
  const lines = playlist.trim().split(/\r?\n/);
  const init = name + '-init.mp4';
  const segments = lines.filter(line => line && !line.startsWith('#'));
  const maps = lines.filter(line => line.includes('URI='));
  if (lines[0] !== '#EXTM3U' || lines[lines.length - 1] !== '#EXT-X-ENDLIST' ||
    !segments.length || maps.length !== 1 || maps[0] !== `#EXT-X-MAP:URI="${init}"` ||
    segments.some((segment, i) => segment !== `${name}-${String(i).padStart(5, '0')}.m4s`)) {
    throw new Error('Invalid HLS playlist');
  }
  const files = [init, ...segments];
  for (const file of files) {
    const stat = await fs.stat(path.join(dir, file));
    if (!stat.isFile() || !stat.size) throw new Error('Empty HLS asset');
  }
  return files;
}

async function generateVariant(
  dir: string, file: string, rendition: Rendition, audio: Audio, trial: boolean, options: HlsProcessingOptions
) {
  const { signal, onEncodeCpu } = options;
  const { name, width, height, bandwidth } = rendition;
  const interval = trial ? 2 : env.HLS.SEGMENT_SECONDS;
  const audioRate = trial ? 96000 : 160000;
  const playlist = name + '.m3u8';
  await run(dir, [
    ...(options.videoEdit ? ['-ss', String(options.videoEdit.startMs / 1000)] : []),
    '-i', file, ...audio.input, '-map', '0:V:0', ...audio.mapping,
    ...(options.videoEdit ? ['-t', String((options.videoEdit.endMs - options.videoEdit.startMs) / 1000)] : []),
    '-c:v', 'libx264', '-preset', env.HLS.FFMPEG_PRESET, '-profile:v', 'high',
    '-crf', String(env.HLS.FFMPEG_CRF), '-vf', `scale=${width}:${height},setsar=1`, '-pix_fmt', 'yuv420p',
    '-maxrate', String(bandwidth), '-bufsize', String(bandwidth * 2),
    '-force_key_frames', 'expr:gte(t,n_forced*' + interval + ')', '-sc_threshold', '0', '-flags', '+cgop',
    ...(audio.hasAudio ? ['-c:a', 'aac', '-b:a', String(audioRate)] : []),
    '-hls_time', String(interval), '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4',
    '-hls_fmp4_init_filename', name + '-init.mp4', '-hls_segment_filename', name + '-%05d.m4s', playlist,
  ], signal, onEncodeCpu);

  const files = await validateVariant(dir, name);
  const manifest = await fs.readFile(path.join(dir, playlist), 'utf8');
  const intervals = Array.from(manifest.matchAll(/^#EXTINF:([\d.]+),/gm), match => Number(match[1]));
  if (intervals.length !== files.length - 1 || intervals.some(n => !Number.isFinite(n) || n <= 0)) {
    throw new Error('Invalid HLS timing');
  }
  let peak = 0;
  if (trial) {
    for (const [index, seconds] of intervals.entries()) {
      const segment = await fs.stat(path.join(dir, files[index + 1]));
      peak = Math.max(peak, Math.ceil(segment.size * 8 / seconds));
    }
  }
  const advertised = trial ? peak : bandwidth + (audio.hasAudio ? audioRate : 0);
  const media = await probe(path.join(dir, playlist), true, signal);
  const video = media.streams.find(stream => stream.codec_name === 'h264');
  const sound = media.streams.find(stream => stream.codec_type === 'audio');
  if (!video || video.width !== width || video.height !== height || !(Number(video.nb_read_packets) > 0) ||
    (audio.hasAudio ? sound?.codec_name !== 'aac' || !(Number(sound.nb_read_packets) > 0) : !!sound)) {
    throw new Error('HLS rendition failed stream validation');
  }

  // Read AVC profile, constraints and level from the encoded initialization segment.
  const init = await fs.readFile(path.join(dir, files[0]));
  const index = init.indexOf('avcC');
  if (index < 0 || index + 8 > init.length) throw new Error('Missing AVC configuration');
  const codecs = 'avc1.' + init.toString('hex', index + 5, index + 8) + (audio.hasAudio ? ',mp4a.40.2' : '');
  return {
    files,
    playlist,
    intervals, advertised,
    descriptor: `#EXT-X-STREAM-INF:BANDWIDTH=${advertised},RESOLUTION=${width}x${height},CODECS="${codecs}"`,
  };
}

function contentType(file: string) {
  if (file.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl';
  if (file.endsWith('.m4a')) return 'audio/mp4';
  if (file.endsWith('.webp')) return 'image/webp';
  return file.endsWith('.mp4') ? 'video/mp4' : 'video/iso.segment';
}

export class HlsService {
  async processToHls(
    sourceUrl: string,
    outputPrefix: string,
    options: HlsProcessingOptions = {}
  ): Promise<HlsProcessingResult> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kruviq-hls-'));
    const { signal } = options;
    const key = (file: string) => `${outputPrefix}/${file}`;
    const url = (file: string) => storageService.publicUrl(key(file));
    try {
      const file = await localInput(sourceUrl, path.join(dir, 'source'), signal);
      const info = await probe(file, false, signal).catch((error: NodeJS.ErrnoException) => {
        if (typeof error.code === 'number') throw new InvalidVideoError('Unreadable or unsupported video');
        throw error;
      });
      const source = sourceMetadata(info, options.contentType, options.videoEdit);
      const trial = (options.profile ?? env.HLS.DELIVERY_PROFILE) === 'trial';
      const active = renditions(source.width, source.height, trial);
      let timeline: number[] | undefined;
      const audio = await audioMapping(dir, source.originalAudio, source.duration, options);
      const master = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS'];
      const assets: string[] = [];
      const playlists: string[] = [];
      for (const rendition of active) {
        const variant = await generateVariant(dir, file, rendition, audio, trial, options);
        timeline ??= variant.intervals;
        if (timeline.length !== variant.intervals.length || timeline.some((n, i) => Math.abs(n - variant.intervals[i]) > 0.05)) {
          throw new Error('Inconsistent HLS segment boundaries');
        }
        rendition.bandwidth = variant.advertised;
        master.push(variant.descriptor, variant.playlist);
        assets.push(...variant.files);
        playlists.push(variant.playlist);
      }

      // Reuse the validated mix, including mute settings, from the first frame.
      await run(dir, [
        '-i', playlists[0], '-map', '0:v:0', '-map', '0:a:0?', '-t', '3',
        '-vf', 'scale=min(iw\\,480):-2', '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac',
        '-movflags', '+faststart', 'preview.mp4',
      ], signal, options.onEncodeCpu);
      // Remux the already trimmed and volume-adjusted AAC. Never use raw source audio.
      const originalSound = audio.hasAudio && !options.soundUrl;
      if (originalSound) {
        await run(dir, ['-i', playlists[0], '-map', '0:a:0', '-c:a', 'copy', '-movflags', '+faststart', 'original.m4a'], signal, options.onEncodeCpu);
        assets.push('original.m4a');
      }
      const thumbnails = [['small.webp', 240], ['medium.webp', 480], ['large.webp', 720]] as const;
      await run(dir, [
        ...(options.videoEdit ? ['-ss', String(options.videoEdit.coverMs / 1000)] : []),
        '-i', file, ...thumbnails.flatMap(([filename, width]) =>
          ['-map', '0:V:0', '-frames:v', '1', '-vf', `scale=min(iw\\,${width}):-2`, filename]),
      ], signal, options.onEncodeCpu);
      assets.push('preview.mp4', ...thumbnails.map(([filename]) => filename));
      await fs.writeFile(path.join(dir, 'master.m3u8'), master.join('\n') + '\n');

      const shared = await options.publicCacheEligible?.();
      for (const name of [...assets, ...playlists, 'master.m3u8']) {
        signal?.throwIfAborted();
        const buffer = await fs.readFile(path.join(dir, name));
        if (!buffer.length) throw new Error('Empty HLS output');
        const cache = !shared ? 'private,no-store' : name.endsWith('.m3u8') ? env.CDN.PLAYLIST_CACHE_CONTROL : env.CDN.ASSET_CACHE_CONTROL;
        await storageService.uploadBuffer(key(name), buffer, contentType(name), cache);
      }
      logger.info('Validated HLS generation uploaded', { outputPrefix, variants: active.length });
      return {
        playbackUrl: url('master.m3u8'),
        playbackKey: key('master.m3u8'),
        ...(originalSound && { originalSoundUrl: url('original.m4a') }),
        thumbnailUrl: url('large.webp'),
        duration: source.duration,
        variants: active.map(({ name, bandwidth }) => ({
          resolution: name, bandwidth, url: url(name + '.m3u8'),
        })),
        previewUrl: url('preview.mp4'),
      };
    } finally {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

export const hlsService = new HlsService();
