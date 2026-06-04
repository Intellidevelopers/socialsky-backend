import crypto from 'crypto';
import path from 'path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../../config/env';

export interface StorageUploadResult {
  key: string;
  url: string;
  cacheControl: string;
}

const endpoint =
  env.R2.ENDPOINT ||
  (env.R2.ACCOUNT_ID ? `https://${env.R2.ACCOUNT_ID}.r2.cloudflarestorage.com` : '');

const s3Client = new S3Client({
  region: 'auto',
  endpoint,
  forcePathStyle: true,
  credentials: {
    accessKeyId: env.R2.ACCESS_KEY_ID,
    secretAccessKey: env.R2.SECRET_ACCESS_KEY,
  },
});

const requireR2Config = () => {
  if (!env.R2.BUCKET || !endpoint || !env.R2.ACCESS_KEY_ID || !env.R2.SECRET_ACCESS_KEY) {
    throw new Error('R2 storage is not configured');
  }
};

export class StorageService {
  buildObjectKey(prefix: string, fileName: string): string {
    const extension = path.extname(fileName).toLowerCase();
    const id = crypto.randomUUID();
    return `${prefix.replace(/^\/|\/$/g, '')}/${id}${extension}`;
  }

  publicUrl(key: string): string {
    if (!env.CDN.BASE_URL) {
      throw new Error('CDN_BASE_URL or R2_PUBLIC_CDN_URL is required for public media URLs');
    }
    return `${env.CDN.BASE_URL}/${key.replace(/^\/+/, '')}`;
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
}

export const storageService = new StorageService();
