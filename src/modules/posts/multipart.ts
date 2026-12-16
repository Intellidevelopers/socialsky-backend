import { ClientSession, model, Schema, Types } from 'mongoose';
import { env } from '../../config/env';
import { AppError, NotFoundError, ValidationError } from '../../shared/errors/app-error';
import { validateSize, validateType } from '../../shared/services/media-ingress';
import { storageService as storage } from '../../shared/services/storage.service';
import Post from './posts.schema';

export const partSize = 5 * 1024 * 1024;
const expiry = () => new Date(Date.now() + 24 * 60 * 60 * 1000);

interface Upload {
  _id: string;
  object: string;
  uploadId: string;
  size: number;
  contentType: string;
  fileName: string;
  checksums: Record<string, string>;
  state: 'open' | 'submitted' | 'cancelled';
  expiresAt: Date;
}

export const UploadSession = model<Upload>('UploadSession', new Schema<Upload>({
  _id: String, object: String, uploadId: String, size: Number, contentType: String, fileName: String,
  checksums: Schema.Types.Mixed, state: String, expiresAt: { type: Date, expires: 0 },
}, { versionKey: false }));

function identity(owner: Types.ObjectId, key: string) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(key)) {
    throw new ValidationError('Invalid upload key');
  }
  return owner + '/' + key;
}
function conflict(): never {
  throw new AppError({ statusCode: 409, code: 'UPLOAD_CONFLICT', message: 'Upload cancelled, expired or changed' });
}

function bytes(row: Upload, n: number) {
  const remaining = row.size - (n - 1) * partSize;
  if (!Number.isInteger(n) || n < 1 || remaining < 1) throw new ValidationError('Invalid part');
  return Math.min(partSize, remaining);
}

function isGone(error: any) {
  return error?.name === 'NoSuchUpload' || error?.$metadata?.httpStatusCode === 404;
}

// The bucket, not a phone's last progress event, determines what survived.
// A successful completion can lose its response before the post transaction.
async function parts(row: Upload) {
  try {
    const listed = await storage.listParts(row.object, row.uploadId);
    return listed.map(part => {
      const n = part.PartNumber!;
      const checksum = row.checksums?.[n];
      if (part.Size !== bytes(row, n) || !part.ETag || !checksum ||
          part.ETag.replace(/^"|"$/g, '').toLowerCase() !== checksum) {
        throw new ValidationError('Part size or checksum mismatch');
      }
      return { PartNumber: n, ETag: part.ETag };
    }).sort((a, b) => a.PartNumber - b.PartNumber);
  } catch (error) {
    if (!isGone(error)) throw error;
    const head = await storage.assertObjectExists(row.object);
    if (head.ContentLength !== row.size || head.ContentType !== row.contentType) conflict();
    return null;
  }
}

export async function startUpload(owner: Types.ObjectId, key: string, input: Pick<Upload, 'fileName'|'contentType'|'size'>) {
  const _id = identity(owner, key);
  const { fileName, contentType, size } = input;
  validateType('video', contentType);
  validateSize(size, contentType);
  if (typeof fileName !== 'string' || !fileName || fileName.length > 255 || /[\\/\r\n]/.test(fileName)) {
    throw new ValidationError('Invalid video name');
  }
  const post = await Post.findOne({ user: owner, submissionKey: key }).select('isDeleted mediaType').lean();
  if (post) {
    if (post.isDeleted || post.mediaType !== 'video') conflict();
    return { postId: String(post._id) };
  }
  let row: Upload | null = await UploadSession.findById(_id).lean();
  if (!row || (row.state === 'open' && row.expiresAt <= new Date())) {
    if (!env.RESUMABLE_UPLOADS) throw new AppError({
      statusCode: 503, code: 'UPLOAD_DISABLED', message: 'Resumable video uploads unavailable',
    });
    const object = storage.buildObjectKey('incoming/' + owner, fileName);
    const uploadId = await storage.startMultipart(object, contentType);
    const fresh: Upload = { _id, state: 'open', object, uploadId, size, contentType, fileName,
      expiresAt: expiry(), checksums: {} };
    let won = false;
    try {
      if (row) {
        won = !!(await UploadSession.replaceOne({ _id, state: 'open', uploadId: row.uploadId }, fresh)).modifiedCount;
      } else {
        await UploadSession.create(fresh);
        won = true;
      }
    } catch (error: any) {
      if (error.code !== 11000) throw error;
    } finally {
      if (!won) await storage.abortMultipart(object, uploadId).catch(() => {});
    }
    row = won ? fresh : await UploadSession.findById(_id).lean();
  }
  if (!row || row.state !== 'open' || row.size !== size || row.contentType !== contentType || row.fileName !== fileName) conflict();
  const listed = await parts(row);
  return { partSize, acknowledged: listed?.map(p => p.PartNumber) ?? [], assembled: listed === null,
    expiresAt: row.expiresAt, generation: row.object.split('/').pop() };
}

async function current(owner: Types.ObjectId, key: string, generation: string) {
  const row = await UploadSession.findOne({ _id: identity(owner, key), state: 'open', expiresAt: { $gt: new Date() } }).lean();
  if (!row) throw new NotFoundError('Upload unavailable');
  if (row.object.split('/').pop() !== generation) conflict();
  return row;
}

export async function grantPart(owner: Types.ObjectId, key: string, generation: string, n: number, checksum: string) {
  if (typeof checksum !== 'string' || !/^[a-f0-9]{32}$/.test(checksum)) throw new ValidationError('Invalid checksum');
  const row = await current(owner, key, generation);
  const size = bytes(row, n);
  const field = 'checksums.' + n;
  const result = await UploadSession.updateOne({
    _id: row._id, uploadId: row.uploadId, state: 'open', [field]: { $in: [null, checksum] },
  }, { $set: { [field]: checksum } });
  if (!result.matchedCount) conflict();
  return storage.signPart(row.object, row.uploadId, n, size, checksum);
}

export async function assembleUpload(owner: Types.ObjectId, key: string, generation: string) {
  const row = await current(owner, key, generation);
  const listed = await parts(row);
  if (listed) {
    if (listed.length !== Math.ceil(row.size / partSize) || listed.some((p,i) => p.PartNumber !== i + 1)) {
      throw new ValidationError('Upload incomplete');
    }
    await storage.finishMultipart(row.object, row.uploadId, listed);
  }
  return {
    fileName: row.fileName, contentType: row.contentType, storageKey: row.object,
    // This transition commits in the same transaction as both post and job.
    claim: async (session: ClientSession) => {
      const result = await UploadSession.updateOne({
        _id: row._id, uploadId: row.uploadId, state: 'open', expiresAt: { $gt: new Date() },
      }, { $set: { state: 'submitted' } }, { session });
      if (!result.modifiedCount) conflict();
    },
  };
}

export async function cancelUpload(owner: Types.ObjectId, key: string) {
  const _id = identity(owner, key);
  // A tombstone also covers cancellation while storage is still starting.
  let open: Upload | null = null;
  try {
    open = await UploadSession.findOneAndUpdate({ _id, state: { $ne: 'submitted' } },
      { $set: { state: 'cancelled', expiresAt: expiry() } }, { upsert: true, returnDocument: 'after' }).lean();
  } catch (error: any) {
    if (error.code !== 11000) throw error;
  }
  // A concurrent starter may have inserted between the upsert's read and
  // write. Resolve any duplicate-key race before acknowledging cancellation.
  if (!open) {
    open = await UploadSession.findOneAndUpdate({ _id, state: 'open' },
      { $set: { state: 'cancelled', expiresAt: expiry() } }, { returnDocument: 'after' }).lean();
  }
  if (open?.uploadId) await storage.abortMultipart(open.object, open.uploadId).catch(() => {});
  const filter = { user: owner, submissionKey: key };
  await Post.updateOne({ ...filter, isDeleted: false, mediaProcessingStatus: { $in: ['queued','processing','failed'] } },
    { $set: { isDeleted: true } });
  return { cancelled: !(await Post.exists({ ...filter, isDeleted: false })) };
}
