import { createReadStream } from 'node:fs';
import { validateMedia, validateSize } from './media-ingress';
import crypto from 'crypto';
import path from 'path';
import {
  CreateMultipartUploadCommand, UploadPartCommand, AbortMultipartUploadCommand,
  ListPartsCommand, CompleteMultipartUploadCommand, CopyObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../../config/env';
import { AppError, ErrorCode } from '../errors/app-error';

export interface StorageUploadResult {
  key: string;
  url: string;
  cacheControl: string;
}

const endpoint =
  env.R2.ENDPOINT ||
  (env.R2.ACCOUNT_ID ? `https://${env.R2.ACCOUNT_ID}.r2.cloudflarestorage.com` : '');

const s3Options = {
  region: 'auto',
  endpoint,
  forcePathStyle: true,
  credentials: {
    accessKeyId: env.R2.ACCESS_KEY_ID,
    secretAccessKey: env.R2.SECRET_ACCESS_KEY,
  },
};
const s3Client = new S3Client(s3Options);
// Presigning sees no body. A generated CRC32 would describe an empty file.
// Each part instead binds the client's Content-MD5 and the exact byte count.
const multipartClient = new S3Client({ ...s3Options, requestChecksumCalculation: 'WHEN_REQUIRED' });

const requireR2Config = () => {
  if (!env.R2.BUCKET || !endpoint || !env.R2.ACCESS_KEY_ID || !env.R2.SECRET_ACCESS_KEY) {
    throw new AppError({
      code: 'STORAGE_UNAVAILABLE',
      message: 'R2 storage is not configured',
      statusCode: 503,
      expose: false,
    });
  }
};

export class StorageService {
  buildObjectKey(prefix: string, fileName: string): string {
    const raw = path.extname(fileName).toLowerCase();
    const extension = /^\.[a-z0-9]{1,10}$/.test(raw) ? raw : '';
    const id = crypto.randomUUID();
    return `${prefix.replace(/^\/|\/$/g, '')}/${id}${extension}`;
  }

  publicUrl(key: string): string {
    if (!env.CDN.BASE_URL) {
      throw new AppError({
        code: 'STORAGE_UNAVAILABLE',
        message: 'CDN_BASE_URL or R2_PUBLIC_CDN_URL is required for public media URLs',
        statusCode: 503,
        expose: false,
      });
    }
    return `${env.CDN.BASE_URL}/${key.replace(/^\/+/, '')}`;
  }

  async uploadFile(key: string, file: Express.Multer.File): Promise<StorageUploadResult> {
    requireR2Config();
    const url = this.publicUrl(key);
    const cacheControl = key.startsWith('uploads/') ? 'private,no-store' : env.CDN.ASSET_CACHE_CONTROL;
    const stream = createReadStream(file.path);
    try {
      await s3Client.send(new PutObjectCommand({
        Bucket: env.R2.BUCKET, Key: key, Body: stream, ContentType: file.mimetype,
        ContentLength: file.size, CacheControl: cacheControl,
      }));
      return { key, url, cacheControl };
    } finally {
      stream.destroy();
    }
  }

  // Never publish a mutable presigned PUT target. Bind both reads and the
  // server-side copy to the version whose metadata we checked.
  async promoteUpload(key: string, kind: string, mime: string, destination: string) {
    const head = await this.assertObjectExists(key);
    validateSize(head.ContentLength ?? 0, mime);
    if (head.ContentType !== mime || !head.ETag) throw new AppError({
      statusCode: 400, code: ErrorCode.VALIDATION_ERROR, message: 'Unexpected upload metadata',
    });
    const source = { Bucket: env.R2.BUCKET, Key: key };
    const first = await s3Client.send(new GetObjectCommand({ ...source, Range: 'bytes=0-31', IfMatch: head.ETag }));
    if (!first.ContentLength || first.ContentLength > 32) {
      (first.Body as any)?.destroy?.();
      throw new AppError({ code: 'STORAGE_UNAVAILABLE', statusCode: 503, message: 'Storage range check failed' });
    }
    const bytes = await first.Body?.transformToByteArray();
    validateMedia(kind, mime, head.ContentLength!, Buffer.from(bytes || []));
    await s3Client.send(new CopyObjectCommand({
      Bucket: source.Bucket, Key: destination, CopySource: source.Bucket + '/' + key, CopySourceIfMatch: head.ETag,
      MetadataDirective: 'REPLACE', ContentType: mime,
      CacheControl: kind === 'video' ? 'private,no-store' : env.CDN.ASSET_CACHE_CONTROL,
    }));
    return { url: this.publicUrl(destination), key: destination };
  }

  async uploadBuffer(
    key: string,
    body: Buffer,
    contentType: string,
    cacheControl = env.CDN.ASSET_CACHE_CONTROL
  ): Promise<StorageUploadResult> {
    requireR2Config();

    await s3Client.send(
      new PutObjectCommand({
        Bucket: env.R2.BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: cacheControl,
      })
    );

    return {
      key,
      url: this.publicUrl(key),
      cacheControl,
    };
  }

  async assertObjectExists(key: string) {
    try {
      requireR2Config();
      return await s3Client.send(
        new HeadObjectCommand({
          Bucket: env.R2.BUCKET,
          Key: key,
        })
      );
    } catch (error: any) {
      const statusCode = Number(error?.$metadata?.httpStatusCode || error?.statusCode || 0);
      if (statusCode === 404 || error?.name === 'NotFound' || error?.name === 'NoSuchKey') {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Signed upload object was not found. Upload the file before completing the post.',
          statusCode: 404,
        });
      }

      if (error instanceof AppError) throw error;

      throw new AppError({
        code: 'STORAGE_UNAVAILABLE',
        message: error?.message || 'Storage is unavailable',
        statusCode: 503,
        expose: false,
      });
    }
  }

  async startMultipart(key: string, contentType: string) {
    requireR2Config();
    const { UploadId } = await multipartClient.send(new CreateMultipartUploadCommand({
      Bucket: env.R2.BUCKET, Key: key, ContentType: contentType, CacheControl: 'private,no-store',
    }));
    if (!UploadId) throw new Error('Missing storage upload ID');
    return UploadId;
  }

  async signPart(key: string, uploadId: string, part: number, bytes: number, checksum: string) {
    requireR2Config();
    const command = new UploadPartCommand({
      Bucket: env.R2.BUCKET, Key: key, UploadId: uploadId, PartNumber: part,
      ContentLength: bytes, ContentMD5: Buffer.from(checksum, 'hex').toString('base64'),
    });
    const expiresIn = 300;
    const grant = await getSignedUrl(multipartClient, command, {
      expiresIn, signableHeaders: new Set(['content-md5', 'content-length']),
    });
    return { grant, expiresIn, contentMD5: command.input.ContentMD5! };
  }

  async listParts(key: string, uploadId: string) {
    requireR2Config();
    const result = await multipartClient.send(new ListPartsCommand({
      Bucket: env.R2.BUCKET, Key: key, UploadId: uploadId, MaxParts: 21,
    }));
    if (result.IsTruncated) throw new Error('Unexpected number of upload parts');
    return result.Parts ?? [];
  }

  async finishMultipart(key: string, uploadId: string, parts: { PartNumber: number; ETag: string }[]) {
    requireR2Config();
    await multipartClient.send(new CompleteMultipartUploadCommand({
      Bucket: env.R2.BUCKET, Key: key, UploadId: uploadId, MultipartUpload: { Parts: parts },
    }));
  }

  async abortMultipart(key: string, uploadId: string) {
    requireR2Config();
    await multipartClient.send(new AbortMultipartUploadCommand({
      Bucket: env.R2.BUCKET, Key: key, UploadId: uploadId,
    }));
  }

  async createSignedUploadUrl(input: {
    key: string;
    contentType: string;
    cacheControl?: string;
  }): Promise<{ key: string; uploadUrl: string; publicUrl: string; expiresIn: number }> {
    requireR2Config();

    const command = new PutObjectCommand({
      Bucket: env.R2.BUCKET,
      Key: input.key,
      ContentType: input.contentType,
      CacheControl: input.cacheControl || env.CDN.ASSET_CACHE_CONTROL,
    });

    const expiresIn = env.R2.SIGNED_UPLOAD_EXPIRES_SECONDS;
    const uploadUrl = await getSignedUrl(s3Client, command, { expiresIn });

    return {
      key: input.key,
      uploadUrl,
      publicUrl: this.publicUrl(input.key),
      expiresIn,
    };
  }

  async createSignedReadUrl(key: string, expiresIn = 3600): Promise<string> {
    requireR2Config();

    const command = new GetObjectCommand({
      Bucket: env.R2.BUCKET,
      Key: key,
    });

    return getSignedUrl(s3Client, command, { expiresIn });
  }
}

export const storageService = new StorageService();
