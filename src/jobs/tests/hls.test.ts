import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { env } from '../../config/env';
import { hlsService, InvalidVideoError, validateVariant } from '../../shared/services/hls.service';
import { storageService } from '../../shared/services/storage.service';

const ffmpeg = env.HLS.FFMPEG_PATH || 'ffmpeg';
const ffprobe = env.HLS.FFPROBE_PATH || 'ffprobe';
const tools = [ffmpeg, ffprobe].every(name => spawnSync(name, ['-version'], { windowsHide: true }).status === 0);
const required = !!process.env.CI || !!env.HLS.FFMPEG_PATH || !!env.HLS.FFPROBE_PATH;
const command = (...args: string[]) => execFileSync(ffmpeg, [
  '-nostdin', '-loglevel', 'error', '-xerror', '-y', ...args,
], { windowsHide: true, timeout: 30_000 });

function tone(samples: Buffer, frequency: number) {
  let real = 0;
  let imaginary = 0;
  const length = samples.length / 2;
  for (let i = 0; i < length; i++) {
    const angle = 2 * Math.PI * frequency * i / 8000;
    real += samples.readInt16LE(i * 2) * Math.cos(angle);
    imaginary += samples.readInt16LE(i * 2) * Math.sin(angle);
  }
  return Math.hypot(real, imaginary) / length;
}

test('reject missing HLS objects, empty segments and out-of-directory references', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playlist-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const playlist = path.join(dir, 'sample.m3u8');
  const text = '#EXTM3U\n#EXT-X-MAP:URI="sample-init.mp4"\nsample-00000.m4s\n#EXT-X-ENDLIST\n';
  await fs.writeFile(playlist, text);
  await assert.rejects(validateVariant(dir, 'sample'), /ENOENT/);
  await fs.writeFile(path.join(dir, 'sample-init.mp4'), 'init');
  await fs.writeFile(path.join(dir, 'sample-00000.m4s'), '');
  await assert.rejects(validateVariant(dir, 'sample'), /Empty HLS/);
  await fs.writeFile(playlist, text.replace('sample-init', '../sample-init'));
  await assert.rejects(validateVariant(dir, 'sample'), /Invalid HLS/);
});

test('stored HLS and preview decode with the selected mix, rotation, VFR and short clips', {
  skip: !tools && !required && 'Set FFMPEG_PATH and FFPROBE_PATH to run the codec suite',
}, async t => {
  assert.ok(tools, 'Both media binaries are required');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codec-fixture-'));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const file = (name: string) => path.join(root, name);
  const clip = file('video.mp4');
  const silent = file('silent.mp4');
  const music = file('track.aac');
  const short = file('short.mp4');
  const rotated = file('rotated.mp4');
  const vfr = file('vfr.mp4');
  command('-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=30', '-f', 'lavfi', '-i', 'sine=f=440:r=48000',
    '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-b:v', '3M', '-c:a', 'aac', clip);
  command('-i', clip, '-an', '-c:v', 'copy', silent);
  command('-f', 'lavfi', '-i', 'sine=f=660:r=48000', '-t', '1', '-c:a', 'aac', music);
  command('-i', silent, '-vf', 'scale=180:320', '-t', '0.2', '-c:v', 'libx264', short);
  if (command('-version').toString().match(/^ffmpeg version [45]\./)) {
    command('-i', short, '-c', 'copy', '-metadata:s:v:0', 'rotate=90', rotated);
  } else {
    command('-display_rotation:v:0', '90', '-i', short, '-c', 'copy', rotated);
  }
  command('-i', silent, '-vf', 'scale=180:320,select=if(lt(n\\,15)\\,1\\,not(mod(n\\,2)))',
    '-vsync', 'vfr', '-c:v', 'libx264', vfr);

  const writes: string[] = [];
  let rejectName = '';
  t.mock.method(storageService, 'publicUrl', (key: string) => key);
  t.mock.method(storageService, 'uploadBuffer', async (key: string, bytes: Buffer) => {
    if (key === rejectName) throw new Error('object write failed');
    writes.push(key);
    await fs.writeFile(file(key), bytes);
    return { key, url: key };
  });
  const selected = { soundUrl: music, soundVolume: 0.5 };
  const scenarios = [
    ['native', clip, {}, true, false],
    ['mixed', clip, selected, true, true],
    ['muted', clip, { ...selected, originalAudioVolume: 0 }, false, true],
    ['music', silent, selected, false, true],
    ['silent', silent, {}, false, false],
    ['short', short, {}, false, false],
    ['rotated', rotated, {}, false, false],
    ['vfr', vfr, {}, false, false],
  ] as const;
  for (const [name, input, settings, original, song] of scenarios) {
    await fs.mkdir(file(name));
    writes.length = 0;
    const result = await hlsService.processToHls(input, name, { ...settings, contentType: 'video/mp4' });
    assert.equal(writes.length, new Set(writes).size, name);
    assert.equal(Boolean(result.originalSoundUrl), original && !song, name);
    assert.equal(writes.includes(name + '/original.m4a'), original && !song, name);
    assert.equal(writes[writes.length - 1], result.playbackKey);
    assert.ok(['large', 'medium', 'small'].every(size => writes.includes(`${name}/${size}.webp`)));
    const master = await fs.readFile(file(result.playbackKey), 'utf8');
    const variants = master.split('\n').filter(line => line.endsWith('.m3u8'));
    assert.equal(variants.length, result.variants.length);
    assert.equal(variants.length, input === clip || input === silent ? 2 : 1);
    assert.equal(master.includes('mp4a.40.2'), original || song);
    if (input === rotated) assert.match(master, /RESOLUTION=320x180/);
    for (const asset of [...variants, 'preview.mp4']) {
      const stored = file(`${name}/${asset}`);
      const info = JSON.parse(execFileSync(ffprobe, [
        '-v', 'error', '-show_streams', '-count_frames', '-of', 'json', stored,
      ], { windowsHide: true, encoding: 'utf8' }));
      const video = info.streams.find((s: any) => s.codec_type === 'video');
      assert.ok(Number(video?.nb_read_frames) > 0, name);
      if (asset !== 'preview.mp4') {
        assert.ok(master.includes(`RESOLUTION=${video.width}x${video.height}`));
        if (input === clip || input === silent) assert.equal(Number(video.nb_read_frames), 90, name);
      }
      assert.equal(info.streams.some((s: any) => s.codec_type === 'audio'), original || song);
      if (original || song) {
        const samples = command('-i', stored, '-ss', '0.2', '-t', '0.5', '-map', '0:a:0',
          '-ac', '1', '-ar', '8000', '-f', 's16le', '-');
        assert.equal(tone(samples, 440) > 100, original, `${name} native ${asset}`);
        assert.equal(tone(samples, 660) > 100, song, `${name} music ${asset}`);
      }
    }
  }

  writes.length = 0;
  const tooLong = file('too-long.mp4');
  command('-f', 'lavfi', '-i', 'color=s=32x32:r=25', '-t', '40.04', '-c:v', 'libx264', tooLong);
  await assert.rejects(hlsService.processToHls(tooLong, 'test'), InvalidVideoError);
  await assert.rejects(hlsService.processToHls(clip, 'test', { contentType: 'video/webm' }), InvalidVideoError);
  await assert.rejects(hlsService.processToHls(music, 'test'));
  await fs.truncate(tooLong, 100 * 1024 * 1024 + 1);
  await assert.rejects(hlsService.processToHls(tooLong, 'test'), InvalidVideoError);
  assert.equal(writes.length, 0);
  rejectName = 'short/source-init.mp4';
  await assert.rejects(hlsService.processToHls(short, 'short'), /object write failed/);
  assert.equal(writes.some(key => key.endsWith('.m3u8')), false);
});
