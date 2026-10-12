import { Types } from 'mongoose';

export interface DecodedKeysetCursor {
  timestamp: Date;
  id: Types.ObjectId;
}

const toBase64Url = (value: string) =>
  Buffer.from(value, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');

const fromBase64Url = (value: string) => {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64').toString('utf8');
};

export const encodeKeysetCursor = (doc: { _id: unknown; createdAt?: Date; updatedAt?: Date }, field: 'createdAt' | 'updatedAt' = 'createdAt') => {
  const timestamp = doc[field];
  const id = (doc._id as any)?.toString?.() || String(doc._id);

  if (!timestamp || !id) return null;

  return toBase64Url(JSON.stringify({
    t: new Date(timestamp).toISOString(),
    id,
  }));
};

export const decodeKeysetCursor = (cursor?: string | null): DecodedKeysetCursor | null => {
  if (!cursor) return null;

  try {
    const parsed = JSON.parse(fromBase64Url(cursor));
    const timestamp = new Date(parsed.t);
    if (Number.isNaN(timestamp.getTime()) || !Types.ObjectId.isValid(parsed.id)) {
      throw new Error('Invalid cursor payload');
    }

    return {
      timestamp,
      id: new Types.ObjectId(parsed.id),
    };
  } catch {
    throw new Error('Invalid pagination cursor');
  }
};

export const buildDescendingKeysetFilter = (
  field: 'createdAt' | 'updatedAt',
  cursor?: DecodedKeysetCursor | null
) => {
  if (!cursor) return {};

  return {
    $or: [
      { [field]: { $lt: cursor.timestamp } },
      { [field]: cursor.timestamp, _id: { $lt: cursor.id } },
    ],
  };
};
