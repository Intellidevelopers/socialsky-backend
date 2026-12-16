import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { env } from '../../config/env';
import { hlsService, InvalidVideoError } from '../../shared/services/hls.service';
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


test('an explicit trim sets the video, preview, audio mix and cover from source timestamps', {
  skip: !tools && !required && 'Set FFMPEG_PATH and FFPROBE_PATH to run the codec suite',
}, async t => {
  assert.ok(tools);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'creator-edit-'));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const file = (name: string) => path.join(root, name);
  const clip = file('source.mp4');
  const music = file('music.aac');
  command('-f','lavfi','-i','color=red:s=160x240:r=24:d=1','-f','lavfi','-i','color=blue:s=160x240:r=24:d=1',
    '-f','lavfi','-i','color=green:s=160x240:r=24:d=1','-f','lavfi','-i','sine=f=440:r=48000:d=3',
    '-filter_complex','[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]','-map','[v]','-map','3:a','-c:v','libx264','-c:a','aac',clip);
  command('-f','lavfi','-i','sine=f=660:r=48000:d=2','-c:a','aac',music);
  const out = file('out');
  await fs.mkdir(out);
  t.mock.method(storageService,'publicUrl',(key:string) => file(key));
  t.mock.method(storageService,'uploadBuffer', async (key:string, bytes:Buffer) => {
    await fs.writeFile(file(key),bytes);
    return {key,url:file(key)};
  });
  const plan = { videoEdit:{startMs:1000,endMs:2750,coverMs:2250},
    originalAudioVolume:0.25,soundVolume:0.5,soundUrl:music };
  const result = await hlsService.processToHls(clip, 'out', plan);
  const color = (name:string) => [...command('-i',file('out/'+name),'-vf','scale=1:1','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-')];
  const duration = Number(execFileSync(ffprobe,['-v','error','-show_entries','format=duration','-of','csv=p=0',file('out/master.m3u8')],{windowsHide:true}).toString().trim());
  t.diagnostic(JSON.stringify({duration,reported:result.duration,first:color('master.m3u8'),cover:color('large.webp')}));
  assert.equal(result.duration,1.75);
  assert.ok(Math.abs(duration-1.75)<0.1);
  for(const name of ['master.m3u8','preview.mp4']) {
    assert.ok(color(name)[2]>200);
    const samples = command('-i',file('out/'+name),'-vn','-ar','8000','-ac','1','-t','1','-f','s16le','-');
    const ratio = tone(samples,660)/tone(samples,440);
    assert.ok(ratio > 1.7 && ratio < 2.3, String(ratio));
  }
  for(const name of ['small.webp','medium.webp','large.webp']) assert.ok(color(name)[1]>100);
  await assert.rejects(hlsService.processToHls(clip,'out',{...plan,videoEdit:{...plan.videoEdit,endMs:4100}}),InvalidVideoError);
  const long = file('long.mp4');
  command('-f','lavfi','-i','color=blue:s=160x240:r=12:d=45','-c:v','libx264',long);
  await assert.rejects(hlsService.processToHls(long,'out',{}),InvalidVideoError);
  const last = await hlsService.processToHls(long,'out',{videoEdit:{startMs:42000,endMs:44000,coverMs:43000}});
  assert.equal(last.duration,2);
  assert.ok(color('master.m3u8')[2]>200);
});
