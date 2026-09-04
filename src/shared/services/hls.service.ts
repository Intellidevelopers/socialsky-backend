import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import ffmpeg from 'fluent-ffmpeg';
import { storageService } from './storage.service';
import { env } from '../../config/env';
import logger from '../logger';

export interface HlsProcessingResult {
  playbackUrl: string;
  playbackKey: string;
  thumbnailUrl: string | null;
  duration: number | null;
  variants: Array<{ resolution: string; bandwidth: number; url: string }>;
  previewUrl: string | null;
}

export interface HlsProcessingOptions {
  soundUrl?: string | null;
  soundVolume?: number;
  originalAudioVolume?: number;
  textOverlays?: any[];
}

type SourceMetadata = {
  width: number;
  height: number;
  duration: number | null;
  bitrate: number | null;
};

type RenditionPreset = {
  name: string;
  landscapeWidth: number;
  landscapeHeight: number;
  bandwidth: number;
};

type HlsRendition = {
  name: string;
  width: number;
  height: number;
  bandwidth: number;
};

const renditionPresets: RenditionPreset[] = [
  { name: '2160p', landscapeWidth: 3840, landscapeHeight: 2160, bandwidth: 20000000 },
  { name: '1440p', landscapeWidth: 2560, landscapeHeight: 1440, bandwidth: 12000000 },
  { name: '1080p', landscapeWidth: 1920, landscapeHeight: 1080, bandwidth: 8000000 },
  { name: '720p', landscapeWidth: 1280, landscapeHeight: 720, bandwidth: 5000000 },
  { name: '480p', landscapeWidth: 854, landscapeHeight: 480, bandwidth: 2500000 },
  { name: '360p', landscapeWidth: 640, landscapeHeight: 360, bandwidth: 1200000 },
  { name: '240p', landscapeWidth: 426, landscapeHeight: 240, bandwidth: 600000 },
];

if (env.HLS.FFMPEG_PATH) {
  ffmpeg.setFfmpegPath(env.HLS.FFMPEG_PATH);
}

if (env.HLS.FFPROBE_PATH) {
  ffmpeg.setFfprobePath(env.HLS.FFPROBE_PATH);
}

export class HlsService {
  async processToHls(
    sourceUrl: string,
    outputPrefix: string,
    options?: HlsProcessingOptions
  ): Promise<HlsProcessingResult> {
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'socialsky-hls-'));
    const startedAt = Date.now();
    let completed = false;

    try {
      const source = await this.probeSource(sourceUrl);
      const activeRenditions = this.resolveRenditions(source);
      logger.info(
        `HLS processing started for ${outputPrefix} with source ${source.width}x${source.height} and renditions: ${activeRenditions.map((r) => r.name).join(', ')}`
      );

      for (const rendition of activeRenditions) {
        await this.generateVariant(sourceUrl, workDir, rendition, options);
      }

      await this.generateThumbnails(sourceUrl, workDir);
      const previewUrl = await this.generatePreviewClip(sourceUrl, workDir, outputPrefix);

      const master = this.createMasterPlaylist(outputPrefix, activeRenditions);
      await fs.writeFile(path.join(workDir, 'master.m3u8'), master);

      const files = await fs.readdir(workDir);
      const uploadedKeys: string[] = [];
      logger.info(`Uploading ${files.length} HLS assets for ${outputPrefix}`);

      for (const file of files) {
        const key = `${outputPrefix}/${file}`;
        const contentType = this.contentTypeFor(file);
        const cacheControl = file.endsWith('.m3u8')
          ? env.CDN.PLAYLIST_CACHE_CONTROL
          : env.CDN.ASSET_CACHE_CONTROL;

        const buffer = await fs.readFile(path.join(workDir, file));
        await storageService.uploadBuffer(key, buffer, contentType, cacheControl);
        uploadedKeys.push(key);
      }

      completed = true;

      return {
        playbackUrl: storageService.publicUrl(`${outputPrefix}/master.m3u8`),
        playbackKey: `${outputPrefix}/master.m3u8`,
        thumbnailUrl: uploadedKeys.includes(`${outputPrefix}/large.webp`)
          ? storageService.publicUrl(`${outputPrefix}/large.webp`)
          : null,
        duration: source.duration,
        variants: activeRenditions.map((rendition) => ({
          resolution: rendition.name,
          bandwidth: rendition.bandwidth,
          url: storageService.publicUrl(`${outputPrefix}/${rendition.name}.m3u8`),
        })),
        previewUrl,
      };
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
      const seconds = Math.round((Date.now() - startedAt) / 1000);
      if (completed) {
        logger.info(`HLS processing finished for ${outputPrefix} in ${seconds}s`);
      } else {
        logger.error(`HLS processing aborted for ${outputPrefix} after ${seconds}s`);
      }
    }
  }

  private generateVariant(
    sourceUrl: string,
    workDir: string,
    rendition: HlsRendition,
    options?: HlsProcessingOptions
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const stderrLines: string[] = [];
      const segmentPattern = path.join(workDir, `${rendition.name}-%05d.m4s`);
      const initFile = `${rendition.name}-init.mp4`;
      
      const isSource = rendition.name === 'source';
      const hasSound = Boolean(options?.soundUrl);
      
      let command = ffmpeg(sourceUrl);

      if (hasSound && options?.soundUrl) {
        command = command.input(options.soundUrl);
      }

      command = command.outputOptions([
        '-g 96',
        '-sc_threshold 0',
        `-hls_time ${env.HLS.SEGMENT_SECONDS}`,
        '-hls_playlist_type vod',
        '-hls_segment_type fmp4',
        `-hls_fmp4_init_filename ${initFile}`,
        `-hls_segment_filename ${segmentPattern}`,
        '-movflags +faststart',
      ]);
      
      if (isSource && !hasSound) {
        // For source rendition without custom sound: copy video codec directly
        command = command
          .videoCodec('copy')
          .audioCodec('copy');
      } else {
        // Encode video variant
        command = command
          .videoCodec('libx264')
          .audioCodec('aac')
          .outputOptions([
            `-preset ${env.HLS.FFMPEG_PRESET}`,
            '-profile:v high',
            '-level 4.1',
            `-crf ${env.HLS.FFMPEG_CRF}`,
            `-vf scale=${rendition.width}:${rendition.height}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1`,
            '-pix_fmt yuv420p',
            `-b:v ${Math.round(rendition.bandwidth / 1000)}k`,
            `-maxrate ${Math.round((rendition.bandwidth * 1.15) / 1000)}k`,
            `-bufsize ${Math.round((rendition.bandwidth * 2) / 1000)}k`,
            '-b:a 160k',
          ]);

        if (hasSound) {
          const origVol = options?.originalAudioVolume ?? 1.0;
          const soundVol = options?.soundVolume ?? 1.0;
          // Mix original audio and selected track, duration matched to video
          command = command.complexFilter([
            `[0:a]volume=${origVol}[a0]`,
            `[1:a]volume=${soundVol}[a1]`,
            `[a0][a1]amix=inputs=2:duration=first:dropout_transition=2[aout]`,
          ], 'aout');
        }
      }

      command
        .output(path.join(workDir, `${rendition.name}.m3u8`))
        .on('end', async () => {
          await this.normalizeVariantPlaylist(workDir, rendition.name);
          resolve();
        })
        .on('stderr', (line: string) => {
          stderrLines.push(line);
          if (stderrLines.length > 20) stderrLines.shift();
        })
        .on('error', (error: Error) => {
          logger.error(`FFmpeg ${rendition.name} stderr:\n${stderrLines.join('\n')}`);
          reject(new Error(`HLS ${rendition.name} failed: ${error.message}`));
        })
        .run();
    });
  }

  private createMasterPlaylist(outputPrefix: string, activeRenditions: HlsRendition[]): string {
    const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS'];

    for (const rendition of activeRenditions) {
      lines.push(
        `#EXT-X-STREAM-INF:BANDWIDTH=${rendition.bandwidth},AVERAGE-BANDWIDTH=${Math.round(rendition.bandwidth * 0.85)},RESOLUTION=${rendition.width}x${rendition.height},CODECS="avc1.640029,mp4a.40.2"`,
        `${rendition.name}.m3u8`
      );
    }

    return `${lines.join('\n')}\n`;
  }

  private probeSource(sourceUrl: string): Promise<SourceMetadata> {
    return new Promise((resolve, reject) => {
      ffmpeg.ffprobe(sourceUrl, (error, metadata) => {
        if (error) return reject(new Error(`Could not probe video source: ${error.message}`));

        const stream = metadata.streams.find((item) => item.codec_type === 'video');
        const width = Number(stream?.width) || 0;
        const height = Number(stream?.height) || 0;
        if (!width || !height) {
          return reject(new Error('Could not determine video source dimensions'));
        }

        resolve({
          width,
          height,
          duration: metadata.format.duration ? Math.round(metadata.format.duration) : null,
          bitrate: metadata.format.bit_rate ? Number(metadata.format.bit_rate) : null,
        });
      });
    });
  }

  private resolveRenditions(source: SourceMetadata): HlsRendition[] {
    const enabled = new Set(env.HLS.RENDITIONS);
    const isPortrait = source.height > source.width;
    const sourceLongEdge = Math.max(source.width, source.height);

    const renditions: HlsRendition[] = [];
    // Always add source first (so it's the default quality in the playlist)
    renditions.push({
      name: 'source',
      width: source.width,
      height: source.height,
      bandwidth: this.sourceBandwidth(source),
    });

    for (const preset of renditionPresets) {
      if (!enabled.has(preset.name)) continue;

      const width = isPortrait ? preset.landscapeHeight : preset.landscapeWidth;
      const height = isPortrait ? preset.landscapeWidth : preset.landscapeHeight;
      const targetLongEdge = Math.max(width, height);
      if (targetLongEdge > sourceLongEdge) continue;

      renditions.push({ name: preset.name, width, height, bandwidth: preset.bandwidth });
    }

    if (renditions.length > 0) return renditions;

    const fallback = renditionPresets.find((preset) => Math.max(preset.landscapeWidth, preset.landscapeHeight) <= sourceLongEdge);
    if (fallback) {
      return [{
        name: fallback.name,
        width: isPortrait ? fallback.landscapeHeight : fallback.landscapeWidth,
        height: isPortrait ? fallback.landscapeWidth : fallback.landscapeHeight,
        bandwidth: fallback.bandwidth,
      }];
    }

    return [{ name: 'source', width: source.width, height: source.height, bandwidth: this.sourceBandwidth(source) }];
  }

  private sourceBandwidth(source: SourceMetadata): number {
    const sourceBitrate = source.bitrate || 0;
    const longEdge = Math.max(source.width, source.height);
    const target =
      longEdge >= 3840 ? 25000000 :
        longEdge >= 2560 ? 14000000 :
          longEdge >= 1920 ? 10000000 :
            longEdge >= 1280 ? 6500000 :
              longEdge >= 854 ? 3500000 :
                1800000;

    // For original quality, use the actual source bitrate without capping!
    return Math.max(target, sourceBitrate);
  }

  private contentTypeFor(file: string) {
    if (file.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl';
    if (file.endsWith('.webp')) return 'image/webp';
    if (file.endsWith('.mp4')) return 'video/mp4';
    if (file.endsWith('.m4s')) return 'video/iso.segment';
    return 'application/octet-stream';
  }

  private async normalizeVariantPlaylist(workDir: string, renditionName: string) {
    const playlistPath = path.join(workDir, `${renditionName}.m3u8`);
    const playlist = await fs.readFile(playlistPath, 'utf8');
    const normalized = playlist
      .split(workDir.replace(/\\/g, '/')).join('')
      .split(workDir).join('')
      .replace(/^[\\/]/gm, '');
    await fs.writeFile(playlistPath, normalized);
  }

  private generateThumbnails(sourceUrl: string, workDir: string): Promise<void> {
    const thumbnails = [
      { filename: 'small.webp', size: '240x?' },
      { filename: 'medium.webp', size: '480x?' },
      { filename: 'large.webp', size: '720x?' },
    ];

    return Promise.all(
      thumbnails.map(
        (thumbnail) =>
          new Promise<void>((resolve, reject) => {
            ffmpeg(sourceUrl)
              .screenshots({
                timestamps: ['1'],
                filename: thumbnail.filename,
                folder: workDir,
                size: thumbnail.size,
              })
              .on('end', () => resolve())
              .on('error', (error: Error) =>
                reject(new Error(`Thumbnail ${thumbnail.filename} failed: ${error.message}`))
              );
          })
      )
    ).then(() => undefined);
  }

  private generatePreviewClip(
    sourceUrl: string,
    workDir: string,
    outputPrefix: string
  ): Promise<string | null> {
    return new Promise((resolve) => {
      const outputPath = path.join(workDir, 'preview.mp4');
      let success = false;

      ffmpeg(sourceUrl)
        .videoCodec('libx264')
        .audioCodec('aac')
        .outputOptions([
          '-ss 1', // Start at 1 second
          '-t 3', // 3 second preview
          '-vf scale=480:-2', // 480p width
          '-crf 23',
          '-preset veryfast',
          '-movflags +faststart',
        ])
        .output(outputPath)
        .on('end', async () => {
          success = true;
          const key = `${outputPrefix}/preview.mp4`;
          const buffer = await fs.readFile(outputPath);
          await storageService.uploadBuffer(
            key,
            buffer,
            'video/mp4',
            env.CDN.ASSET_CACHE_CONTROL
          );
          resolve(storageService.publicUrl(key));
        })
        .on('error', (error) => {
          logger.warn('Failed to generate preview clip, continuing anyway:', error.message);
          resolve(null);
        })
        .run();
    });
  }
}

export const hlsService = new HlsService();
