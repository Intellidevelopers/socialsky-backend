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

// ── Size limits ────────────────────────────────────────────────────────────────
const IMAGE_MAX_SIZE = 10 * 1024 * 1024;  // 10 MB
const VIDEO_MAX_SIZE = 200 * 1024 * 1024; // 200 MB (trimmed server-side for reels)

// ── Generic post upload (image OR video) ──────────────────────────────────────
export const postUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: VIDEO_MAX_SIZE, // generous limit; video.service trims reels
  },
  fileFilter: (_req, file, cb) => {
    const allowed = [...ALLOWED_IMAGE_TYPES, ...ALLOWED_VIDEO_TYPES];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(
        new Error(
          `Unsupported file type: ${file.mimetype}. Allowed: jpg, png, webp, gif, heic, heif, dng, mp4, mov, avi, webm`
        ) as any
      );
    }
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
