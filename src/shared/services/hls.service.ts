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
}

const renditions = [
  { name: '1080p', width: 1920, height: 1080, bandwidth: 5000000 },
  { name: '720p', width: 1280, height: 720, bandwidth: 2800000 },
  { name: '480p', width: 854, height: 480, bandwidth: 1400000 },
  { name: '360p', width: 640, height: 360, bandwidth: 800000 },
];

const activeRenditions = renditions.filter((rendition) => env.HLS.RENDITIONS.includes(rendition.name));

if (env.HLS.FFMPEG_PATH) {
  ffmpeg.setFfmpegPath(env.HLS.FFMPEG_PATH);
}

if (env.HLS.FFPROBE_PATH) {
  ffmpeg.setFfprobePath(env.HLS.FFPROBE_PATH);
}

export class HlsService {
  async processToHls(sourceUrl: string, outputPrefix: string): Promise<HlsProcessingResult> {
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'socialsky-hls-'));
    const startedAt = Date.now();
    let completed = false;

    try {
      logger.info(`HLS processing started for ${outputPrefix} with renditions: ${activeRenditions.map((r) => r.name).join(', ')}`);

      for (const rendition of activeRenditions) {
        await this.generateVariant(sourceUrl, workDir, rendition);
      }

      await this.generateThumbnails(sourceUrl, workDir);

      const master = this.createMasterPlaylist(outputPrefix);
      await fs.writeFile(path.join(workDir, 'master.m3u8'), master);

      const files = await fs.readdir(workDir);
      const uploadedKeys: string[] = [];
      logger.info(`Uploading ${files.length} HLS assets for ${outputPrefix}`);

      for (const file of files) {
        const key = `${outputPrefix}/${file}`;
        const contentType = file.endsWith('.m3u8')
          ? 'application/vnd.apple.mpegurl'
          : file.endsWith('.webp')
            ? 'image/webp'
            : 'video/mp2t';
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
        duration: null,
        variants: activeRenditions.map((rendition) => ({
          resolution: rendition.name,
          bandwidth: rendition.bandwidth,
          url: storageService.publicUrl(`${outputPrefix}/${rendition.name}.m3u8`),
        })),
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
    rendition: { name: string; width: number; height: number; bandwidth: number }
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const stderrLines: string[] = [];

      ffmpeg(sourceUrl)
        .videoCodec('libx264')
        .audioCodec('aac')
        .outputOptions([
          `-preset ${env.HLS.FFMPEG_PRESET}`,
          '-profile:v baseline',
          '-level 3.1',
          '-g 48',
          '-sc_threshold 0',
          '-hls_time 2',
          '-hls_playlist_type vod',
          '-hls_segment_type mpegts',
          `-hls_segment_filename ${path.join(workDir, `${rendition.name}-%05d.ts`)}`,
          `-vf scale=${rendition.width}:${rendition.height}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1`,
          '-pix_fmt yuv420p',
          `-b:v ${Math.round(rendition.bandwidth / 1000)}k`,
          `-maxrate ${Math.round((rendition.bandwidth * 1.2) / 1000)}k`,
          `-bufsize ${Math.round((rendition.bandwidth * 2) / 1000)}k`,
          '-b:a 128k',
        ])
        .output(path.join(workDir, `${rendition.name}.m3u8`))
        .on('end', () => resolve())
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

  private createMasterPlaylist(outputPrefix: string): string {
    const lines = ['#EXTM3U', '#EXT-X-VERSION:3'];

    for (const rendition of activeRenditions) {
      lines.push(
        `#EXT-X-STREAM-INF:BANDWIDTH=${rendition.bandwidth},RESOLUTION=${rendition.width}x${rendition.height}`,
        `${rendition.name}.m3u8`
      );
    }

    return `${lines.join('\n')}\n`;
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
}

export const hlsService = new HlsService();
