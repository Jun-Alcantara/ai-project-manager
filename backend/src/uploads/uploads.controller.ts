import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  MAX_UPLOAD_BYTES,
  UploadsService,
  type UploadedFileLike,
} from './uploads.service';

@Controller('api/uploads')
export class UploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  upload(@UploadedFile() file: UploadedFileLike) {
    return this.uploadsService.save(file);
  }

  /**
   * Resolves a stored attachment. In S3 mode this redirects to a freshly
   * signed URL; on disk it sends the file.
   *
   * Deliberately unauthenticated, matching the static `/uploads` route this
   * replaced: attachments are rendered by `<img>`/`<video>` tags, which cannot
   * carry an Authorization header. The protection is that keys are random
   * UUIDs and the bucket itself stays private — the same posture as before,
   * minus the disk.
   */
  @Get(':key')
  async resolve(@Param('key') key: string, @Res() res: Response) {
    const signed = await this.uploadsService.signedUrl(key);
    if (signed) {
      res.redirect(302, signed);
      return;
    }

    const path = this.uploadsService.diskPath(key);
    if (!path) {
      throw new NotFoundException('Attachment not found');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(path);
  }
}

/**
 * Attachments uploaded before the S3 move were handed out as `/uploads/<key>`
 * and those URLs are sitting in task descriptions in the database. The static
 * mount that served them is gone, so this keeps them resolving.
 */
@Controller('uploads')
export class LegacyUploadsController {
  constructor(private readonly uploads: UploadsController) {}

  @Get(':key')
  resolve(@Param('key') key: string, @Res() res: Response) {
    return this.uploads.resolve(key, res);
  }
}
