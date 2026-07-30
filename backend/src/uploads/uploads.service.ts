import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { mkdir, writeFile } from 'fs/promises';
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

@Injectable()
export class UploadsService {
  private readonly storageDir: string;
  private readonly publicBaseUrl: string;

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
    // crafted filename cannot escape the storage directory.
    const storedName = `${randomUUID()}${extension}`;
    await mkdir(this.storageDir, { recursive: true });
    await writeFile(join(this.storageDir, storedName), file.buffer);

    return {
      url: `${this.publicBaseUrl}/uploads/${storedName}`,
      name: file.originalname,
    };
  }
}
