import { AppError, ValidationError } from '../errors/app-error';

export const VIDEO_BYTES = 100 * 1024 * 1024;
export const IMAGE_BYTES = 10 * 1024 * 1024;
export const VIDEO_SECONDS = 40;

const signatures: Record<string, (head: Buffer) => boolean> = {
  'image/jpeg': b => b[0] === 255 && b[1] === 216 && b[2] === 255,
  'image/png': b => b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
  'image/gif': b => /^GIF8[79]a/.test(b.toString('latin1', 0, 6)),
  'image/webp': b => riff(b, 'WEBP'),
  'image/x-adobe-dng': b => ['49492a00', '4d4d002a'].includes(b.subarray(0, 4).toString('hex')),
  'video/mp4': b => isMovie(b),
  'video/quicktime': b => isMovie(b) || ['moov', 'mdat', 'wide'].includes(b.toString('latin1', 4, 8)),
  'video/x-msvideo': b => riff(b, 'AVI '),
  'video/webm': b => b.subarray(0, 4).toString('hex') === '1a45dfa3',
};
function riff(b: Buffer, type: string) {
  return b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === type;
}
function isMovie(b: Buffer) {
  return b.toString('latin1', 4, 8) === 'ftyp' && /^(iso|mp4|avc|qt  |M4V|3gp|dash|MSNV)/i.test(b.toString('latin1', 8, 12));
}
for (const type of ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence']) {
  signatures[type] = b => /^ftyp(hei[cfsx]|hev[cxs]|mif1|msf1)/.test(b.toString('latin1', 4, 12));
}

export function validateType(kind: string, mime: string) {
  if (!Object.prototype.hasOwnProperty.call(signatures, mime) || !mime.startsWith(kind + '/')) {
    throw new ValidationError('Unsupported media type');
  }
}

export function validateSize(bytes: number, mime: string) {
  const video = mime.startsWith('video/');
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new ValidationError('Empty or unknown media size');
  if (bytes > (video ? VIDEO_BYTES : IMAGE_BYTES)) throw new AppError({
    code: 'LIMIT_FILE_SIZE', statusCode: 413, message: video ? 'Video exceeds 100 MiB' : 'Photo exceeds 10 MiB',
  });
}

export function validateMedia(kind: string, mime: string, bytes: number, head: Buffer) {
  validateType(kind, mime);
  validateSize(bytes, mime);
  if (!signatures[mime](head)) throw new ValidationError('File does not match the selected media type');
}
