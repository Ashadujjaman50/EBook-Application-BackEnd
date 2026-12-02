const fs = require('node:fs');
const path = require('node:path');
const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} = require('@aws-sdk/client-s3');

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

function sanitizeSegment(input) {
  return String(input || 'item').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
}

function buildStorageKey({ uid, assetId, mimeType }) {
  const safeUid = sanitizeSegment(uid);
  const safeId = sanitizeSegment(assetId);
  const ext = MIME_TO_EXT[String(mimeType || '').toLowerCase()] || '.jpg';
  return `${safeUid}/${safeId}${ext}`;
}

/**
 * Local disk-backed media storage service (`uploads/`), used automatically when S3 env
 * variables are not configured (e.g. local offline development & unit tests).
 */
class LocalDiskMediaStorage {
  constructor(rootDir = path.resolve(process.cwd(), process.env.UPLOAD_DIR || 'uploads')) {
    this.rootDir = rootDir;
    fs.mkdirSync(this.rootDir, { recursive: true });
  }

  async saveObject({ uid, assetId, mimeType, buffer }) {
    const storageKey = buildStorageKey({ uid, assetId, mimeType });
    const fullPath = path.join(this.rootDir, storageKey);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    await fs.promises.writeFile(fullPath, buffer);
    return {
      storageKey,
      fileSizeBytes: buffer.length,
      publicUrl: null,
    };
  }

  async getObjectStream(storageKey) {
    const normalized = path.normalize(storageKey).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(this.rootDir, normalized);
    if (!fullPath.startsWith(this.rootDir) || !fs.existsSync(fullPath)) {
      return null;
    }
    return {
      stream: fs.createReadStream(fullPath),
      contentType: inferContentType(fullPath),
    };
  }

  async deleteObject(storageKey) {
    if (!storageKey) return;
    const normalized = path.normalize(storageKey).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(this.rootDir, normalized);
    if (!fullPath.startsWith(this.rootDir)) return;
    await fs.promises.unlink(fullPath).catch(() => {});
  }
}

/**
 * S3-compatible Bucket storage (e.g. akhor-media bucket, Cloudflare R2, AWS S3, Tigris).
 */
class S3MediaStorage {
  constructor({
    bucket,
    endpoint,
    region = 'auto',
    accessKeyId,
    secretAccessKey,
    publicBaseUrl = '',
    forcePathStyle = true,
  }) {
    this.bucket = bucket;
    this.publicBaseUrl = String(publicBaseUrl || '').replace(/\/+$/, '');
    this.client = new S3Client({
      region,
      endpoint,
      forcePathStyle,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    });
  }

  async saveObject({ uid, assetId, mimeType, buffer }) {
    const storageKey = buildStorageKey({ uid, assetId, mimeType });
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: storageKey,
        Body: buffer,
        ContentType: mimeType || 'image/jpeg',
        CacheControl: 'public, max-age=604800',
      })
    );
    return {
      storageKey,
      fileSizeBytes: buffer.length,
      publicUrl: this.publicBaseUrl ? `${this.publicBaseUrl}/${storageKey}` : null,
    };
  }

  async getObjectStream(storageKey) {
    try {
      const res = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: storageKey,
        })
      );
      if (!res.Body) return null;
      return {
        stream: res.Body,
        contentType: res.ContentType || inferContentType(storageKey),
      };
    } catch (err) {
      if (err.$metadata?.httpStatusCode === 404 || err.name === 'NoSuchKey') {
        return null;
      }
      throw err;
    }
  }

  async deleteObject(storageKey) {
    if (!storageKey) return;
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: storageKey,
      })
    );
  }
}

function createMediaStorage() {
  const bucket = process.env.S3_BUCKET;
  const endpoint = process.env.S3_ENDPOINT;
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;

  if (bucket && endpoint && accessKeyId && secretAccessKey) {
    return new S3MediaStorage({
      bucket,
      endpoint,
      region: process.env.S3_REGION || 'auto',
      accessKeyId,
      secretAccessKey,
      publicBaseUrl: process.env.S3_PUBLIC_BASE_URL || '',
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
    });
  }

  return new LocalDiskMediaStorage();
}

function inferContentType(filePath) {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

module.exports = {
  LocalDiskMediaStorage,
  S3MediaStorage,
  createMediaStorage,
  MIME_TO_EXT,
};
