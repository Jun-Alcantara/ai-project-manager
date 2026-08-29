import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'crypto';
import { existsSync } from 'fs';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { extname, join } from 'path';

/**
 * The shape multer hands us. Declared locally so the project does not need
 * @types/multer just for one endpoint.
 */
export interface UploadedFileLike {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** How long a presigned download link stays valid. */
const SIGNED_URL_TTL_SECONDS = 15 * 60;

/**
 * Anything the BlockNote editor can render as a block, plus generic files.
 * Kept as prefixes so any image/*, video/* or audio/* codec is accepted.
 */
const ALLOWED_PREFIXES = ['image/', 'video/', 'audio/'];
const ALLOWED_TYPES = new Set([
  'application/pdf',
  'application/zip',
  'text/plain',
  'text/csv',
  'text/markdown',
]);

/** Extensions that could execute if a browser were ever tricked into it. */
const BLOCKED_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.svg',
  '.xhtml',
  '.js',
  '.mjs',
  '.php',
]);

/**
 * Disk mode never records the original Content-Type, so `getImageBytes`
 * infers it from the extension baked into the generated filename.
 */
const IMAGE_EXTENSION_MIME_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.avif': 'image/avif',
};

/**
 * Attachment storage.
 *
 * Two backends. With `S3_BUCKET` set, objects go to S3 and the bucket stays
 * private. Without it, files land on local disk — that is the local-dev path
 * and the reason `UPLOADS_DIR` still exists.
 *
 * Either way the URL handed back is a permanent one on this API
 * (`/api/uploads/<key>`), never a presigned link. Attachment URLs are written
 * into task descriptions and live in the database indefinitely; a presigned URL
 * would expire and leave a dead image behind. The API resolves the key to a
 * fresh signed URL on each request instead.
 */
@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);
  private readonly storageDir: string;
  private readonly publicBaseUrl: string;
  private readonly bucket: string;
  private readonly s3: S3Client | null;

  constructor(configService: ConfigService) {
    this.storageDir = configService.get<string>(
      'UPLOADS_DIR',
      join(process.cwd(), 'uploads'),
    );
    // Absolute so the URL keeps working if the frontend is on another origin.
    this.publicBaseUrl = configService.get<string>(
      'PUBLIC_API_URL',
      `http://localhost:${configService.get<string>('PORT', '3001')}`,
    );
    this.bucket = configService.get<string>('S3_BUCKET', '');

    // Credentials are left to the default provider chain, so an instance role
    // works as well as an explicit AWS_ACCESS_KEY_ID pair.
    this.s3 = this.bucket
      ? new S3Client({
          region: configService.get<string>('S3_REGION', 'us-east-1'),
          endpoint: configService.get<string>('S3_ENDPOINT') || undefined,
          forcePathStyle:
            configService.get<string>('S3_FORCE_PATH_STYLE') === 'true',
        })
      : null;

    this.logger.log(
      this.s3
        ? `Attachments stored in s3://${this.bucket}`
        : `Attachments stored on disk at ${this.storageDir} (set S3_BUCKET to use S3)`,
    );
  }

  /** True when objects live in S3 rather than on the local disk. */
  get usesS3(): boolean {
    return this.s3 !== null;
  }

  getStorageDir(): string {
    return this.storageDir;
  }

  async save(file: UploadedFileLike): Promise<{ url: string; name: string }> {
    if (!file?.buffer?.length) {
      throw new BadRequestException('No file was uploaded');
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new BadRequestException(
        `File is larger than the ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)}MB limit`,
      );
    }

    const isAllowed =
      ALLOWED_PREFIXES.some((prefix) => file.mimetype.startsWith(prefix)) ||
      ALLOWED_TYPES.has(file.mimetype);
    if (!isAllowed) {
      throw new BadRequestException(`Unsupported file type: ${file.mimetype}`);
    }

    const extension = extname(file.originalname).toLowerCase();
    if (BLOCKED_EXTENSIONS.has(extension)) {
      throw new BadRequestException(`Unsupported file type: ${extension}`);
    }

    // The stored name is generated, never derived from originalname, so a
    // crafted filename cannot escape the storage directory or the key prefix.
    const storedName = `${randomUUID()}${extension}`;

    if (this.s3) {
      await this.s3.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: this.objectKey(storedName),
          Body: file.buffer,
          ContentType: file.mimetype,
          // Belt and braces alongside the blocked-extension check: even if
          // something renderable slips through, the browser will not sniff it.
          ContentDisposition: 'inline',
        }),
      );
    } else {
      await mkdir(this.storageDir, { recursive: true });
      await writeFile(join(this.storageDir, storedName), file.buffer);
    }

    return {
      url: `${this.publicBaseUrl}/api/uploads/${storedName}`,
      name: file.originalname,
    };
  }

  /**
   * A short-lived S3 URL for `storedName`, or null in disk mode (where the
   * controller streams the file instead).
   *
   * Throws on a key that is not a bare generated filename — the key is a path
   * segment from a public route, so it must never reach S3 or the filesystem
   * with traversal in it.
   */
  async signedUrl(storedName: string): Promise<string | null> {
    this.assertSafeKey(storedName);
    if (!this.s3) return null;

    return getSignedUrl(
      this.s3,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: this.objectKey(storedName),
      }),
      { expiresIn: SIGNED_URL_TTL_SECONDS },
    );
  }

  /**
   * Raw bytes for an image attachment, for handing to a vision-capable MCP
   * tool result — not a generic download path. Returns null when the key
   * does not resolve to a stored file, and throws if it resolves to
   * something that isn't an image.
   */
  async getImageBytes(
    storedName: string,
  ): Promise<{ data: Buffer; mimeType: string } | null> {
    this.assertSafeKey(storedName);

    let data: Buffer;
    let mimeType: string;

    if (this.s3) {
      let object;
      try {
        object = await this.s3.send(
          new GetObjectCommand({
            Bucket: this.bucket,
            Key: this.objectKey(storedName),
          }),
        );
      } catch (error) {
        if ((error as { name?: string }).name === 'NoSuchKey') return null;
        throw error;
      }
      if (!object.Body) return null;
      data = Buffer.from(await object.Body.transformToByteArray());
      mimeType = object.ContentType ?? 'application/octet-stream';
    } else {
      const path = this.diskPath(storedName);
      if (!path) return null;
      data = await readFile(path);
      mimeType =
        IMAGE_EXTENSION_MIME_TYPES[extname(path).toLowerCase()] ??
        'application/octet-stream';
    }

    if (!mimeType.startsWith('image/')) {
      throw new BadRequestException('That attachment is not an image');
    }
    return { data, mimeType };
  }

  /** Absolute path for `storedName` in disk mode, or null if it is missing. */
  diskPath(storedName: string): string | null {
    this.assertSafeKey(storedName);
    const full = join(this.storageDir, storedName);
    return existsSync(full) ? full : null;
  }

  private objectKey(storedName: string): string {
    return `uploads/${storedName}`;
  }

  private assertSafeKey(storedName: string): void {
    if (!/^[a-f0-9-]{36}(\.[a-z0-9]{1,10})?$/i.test(storedName)) {
      throw new BadRequestException('Not a valid attachment reference');
    }
  }
}
