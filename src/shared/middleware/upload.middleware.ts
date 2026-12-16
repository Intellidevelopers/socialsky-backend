import { createWriteStream } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline, Transform } from 'node:stream';
import { validateMedia, validateSize, VIDEO_BYTES } from '../services/media-ingress';
import { AppError, ValidationError } from '../errors/app-error';
import multer from 'multer';

// ── Allowed MIME types ─────────────────────────────────────────────────────────
const ALLOWED_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
  'image/x-adobe-dng',
];
const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/webm'];
const ALLOWED_AUDIO_TYPES = ['audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm'];

// ── Size limits ────────────────────────────────────────────────────────────────
const IMAGE_MAX_SIZE = 10 * 1024 * 1024;  // 10 MB

const AUDIO_MAX_SIZE = 25 * 1024 * 1024; // 25 MB

export const soundUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: AUDIO_MAX_SIZE, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_AUDIO_TYPES.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Unsupported audio type. Upload MP3, M4A, AAC, WAV, OGG, or WebM audio.') as any);
  },
});

// ── Generic post upload (image OR video) ──────────────────────────────────────
// Keep multipart media off the JS heap. Each request has one aggregate budget
// and each temporary file is removed on response completion or disconnect.
const totals = new WeakMap<object, number>();
// Count bytes until the response closes, including time waiting on storage.
const MAX_STAGED_BYTES = 512 * 1024 * 1024;
let stagedBytes = 0;
const disk: multer.StorageEngine = {
  _handleFile(req, file, done) {
    const path = join(tmpdir(), 'kruviq-' + randomUUID());
    const digest = createHash('sha256');
    let size = 0;
    let reserved = 0;
    let rejection: Error | undefined;
    let head = Buffer.alloc(0);
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        if (rejection) return callback(); // drain without allocating or writing more
        size += chunk.length;
        totals.set(req, (totals.get(req) || 0) + chunk.length);
        try {
          validateSize(size, file.mimetype);
          validateSize(totals.get(req)!, 'video/mp4');
          if (stagedBytes + chunk.length > MAX_STAGED_BYTES) throw new AppError({
            code: 'UPLOAD_BUSY', message: 'Upload capacity reached. Try again shortly.', statusCode: 503, expose: true,
          });
          reserved += chunk.length;
          stagedBytes += chunk.length;
          if (head.length < 32) head = Buffer.concat([head, chunk.subarray(0, 32 - head.length)]);
          digest.update(chunk);
          callback(null, chunk);
        } catch (error) { rejection = error as Error; callback(); }
      },
    });
    const cleanup = () => {
      stagedBytes -= reserved;
      reserved = 0;
      void unlink(path).catch(() => {});
    };
    req.res!.once('close', cleanup);
    pipeline(file.stream, meter, createWriteStream(path, { flags: 'wx', mode: 0o600 }), error => {
      try {
        if (rejection) throw rejection;
        if (error || req.aborted || req.res?.destroyed) throw error || new ValidationError('Upload interrupted');
        validateMedia(file.mimetype.split('/')[0], file.mimetype, size, head);
        done(null, { path, size, filename: digest.digest('hex') });
      } catch (err) {
        cleanup();
        done(err);
      }
    });
  },
  _removeFile(_req, file, done) {
    if (!file.path) return done(null);
    unlink(file.path).then(() => done(null), () => done(null));
  },
};

export const postUpload = multer({
  storage: disk,
  limits: { files: 10, parts: 40, fields: 29, fieldSize: 64 * 1024, fileSize: VIDEO_BYTES + 1 },
  fileFilter: (_req, file, cb) => {
    if ([...ALLOWED_IMAGE_TYPES, ...ALLOWED_VIDEO_TYPES].includes(file.mimetype)) cb(null, true);
    else cb(new ValidationError('Unsupported media type'));
  },
});

// ── Image-only upload (kept for other modules e.g. avatar) ────────────────────
export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMAGE_MAX_SIZE },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_TYPES.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed (jpg, png, webp, gif, heic, heif, dng)') as any);
    }
  },
});
