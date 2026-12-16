import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { env } from '../../config/env';
import { hlsService } from '../../shared/services/hls.service';
import { storageService } from '../../shared/services/storage.service';

const ffmpeg = env.HLS.FFMPEG_PATH || 'ffmpeg';
const ffprobe = env.HLS.FFPROBE_PATH || 'ffprobe';
const tools = [ffmpeg, ffprobe].every(name => spawnSync(name, ['-version'], { windowsHide: true }).status === 0);
const required = !!process.env.CI || !!env.HLS.FFMPEG_PATH || !!env.HLS.FFPROBE_PATH;
const run = (...args: string[]) => execFileSync(ffmpeg, [
  '-nostdin', '-loglevel', 'error', '-xerror', '-y', ...args,
], { windowsHide: true, timeout: 60_000 });

test('delivery profiles decode, align, publish in dependency order and honor the audience', {
  skip: !tools && !required && 'Set FFMPEG_PATH and FFPROBE_PATH to run the codec suite',
}, async t => {
  assert.ok(tools);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'delivery-'));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const file = (name: string) => path.join(root, name);
  const clip = file('video.mp4');
  run('-f', 'lavfi', '-i', 'testsrc2=size=540x960:rate=24', '-f', 'lavfi', '-i', 'sine=f=440:r=48000',
    '-t', '9', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-b:v', '3M', '-c:a', 'aac', clip);
  const sizes = new Map<string, number>();
  t.mock.method(storageService, 'publicUrl', (key: string) => key);
  t.mock.method(storageService, 'uploadBuffer', async (key: string, bytes: Buffer, _type: string, policy: string) => {
    if (key.startsWith('standard/')) assert.equal(policy, 'private,no-store');
    else assert.match(policy, /^public,/);
    assert.ok(!sizes.has(key), key);
    sizes.set(key, bytes.length);
    await fs.writeFile(file(key), bytes);
    return { key, url: key };
  });
  const floor: number[] = [];
  for (const profile of ['standard', 'trial'] as const) {
    await fs.mkdir(file(profile));
    const start = performance.now();
    let cpu = 0;
    const result = await hlsService.processToHls(clip, profile, {
      profile, contentType: 'video/mp4', onEncodeCpu: seconds => { cpu += seconds; },
      publicCacheEligible: async () => profile === 'trial',
    });
    const wall = Math.round(performance.now() - start);
    const keys = [...sizes.keys()].filter(k => k.startsWith(profile + '/'));
    assert.equal(keys[keys.length - 1], result.playbackKey);
    assert.equal(keys.filter(k => k.endsWith('/preview.mp4')).length, 1);
    assert.equal(result.variants.length, profile === 'standard' ? 2 : 4);
    const master = await fs.readFile(file(result.playbackKey), 'utf8');
    const dimensions = Array.from(master.matchAll(/RESOLUTION=(\d+x\d+)/g), m => m[1]);
    assert.equal(new Set(dimensions).size, result.variants.length);
    for (const key of keys.filter(k => /\.(webp|m3u8|preview.mp4)$/.test(k))) {
      run('-i', file(key), '-f', 'null', '-');
    }
    let reference: string[] | undefined;
    const variants = [];
    for (const { resolution, url, bandwidth } of result.variants) {
      const playlist = await fs.readFile(file(url), 'utf8');
      const durations = playlist.split('\n').filter(line => line.startsWith('#EXTINF:'));
      reference ??= durations;
      assert.deepEqual(durations, reference);
      const segments = keys.filter(k => k.startsWith(profile + '/' + resolution + '-') && k.endsWith('.m4s'));
      assert.equal(segments.length, profile === 'standard' ? 3 : 5);
      assert.ok(segments.every(key => keys.indexOf(key) < keys.indexOf(url)));
      const init = profile + '/' + resolution + '-init.mp4';
      const total = segments.reduce((sum, k) => sum + sizes.get(k)!, sizes.get(init)!);
      const first = sizes.get(init)! + sizes.get(segments[0])! + sizes.get(url)! + sizes.get(result.playbackKey)!;
      variants.push({ resolution, bandwidth, total, first });
    }
    const lowest = variants[variants.length - 1];
    floor.push(lowest.total);
    t.diagnostic(JSON.stringify({
      profile, encodeCpuSeconds: Number(cpu.toFixed(3)), wallMs: wall, variants,
      publishedBytes: keys.reduce((sum, k) => sum + sizes.get(k)!, 0),
      lowestBytesPerMinute: Math.round(lowest.total * 60 / 9),
      // Ideal sequential transfer estimate only. Excludes loss, decode, ABR, DNS and TLS.
      firstResourcesModelMs: { A: Math.round(4 * 150 + lowest.first * 8 / 5000),
        B: Math.round(4 * 300 + lowest.first * 8 / 1000) },
    }));
  }
  assert.ok(floor[1] < floor[0]);
});
