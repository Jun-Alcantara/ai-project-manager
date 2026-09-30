import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  ParseIntPipe,
  Query,
  Body,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';
import { DocumentsService } from './documents.service';
import {
  CreateDocumentDto,
  SaveBlocksDto,
  ShareDocumentDto,
  UpdateDocumentDto,
} from './dto/documents.dto';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

@Controller('api/projects/:projectId/documents')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
@RequireModule('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  list(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documents.listDocuments(projectId, req.user.id);
  }

  @Post()
  create(
    @Param('projectId') projectId: string,
    @Body() dto: CreateDocumentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documents.createDocument(projectId, dto, req.user.id);
  }

  @Get(':documentId')
  get(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documents.getDocument(projectId, documentId, req.user.id);
  }

  @Patch(':documentId')
  update(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Body() dto: UpdateDocumentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documents.updateDocument(
      projectId,
      documentId,
      dto,
      req.user.id,
    );
  }

  /** Partial body save: only the blocks that changed. */
  @Patch(':documentId/blocks')
  saveBlocks(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Body() dto: SaveBlocksDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documents.saveBlocks(projectId, documentId, dto, req.user.id);
  }

  @Get(':documentId/versions')
  listVersions(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documents.listVersions(projectId, documentId, req.user.id);
  }

  @Get(':documentId/versions/:version')
  getVersion(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Param('version', ParseIntPipe) version: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documents.getVersion(
      projectId,
      documentId,
      version,
      req.user.id,
    );
  }

  /** `from` defaults to the previous version still in history. */
  @Get(':documentId/versions/:version/diff')
  diffVersions(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Param('version', ParseIntPipe) version: number,
    @Query('from', new ParseIntPipe({ optional: true }))
    from: number | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documents.diffVersions(
      projectId,
      documentId,
      version,
      from,
      req.user.id,
    );
  }

  @Post(':documentId/versions/:version/restore')
  restoreVersion(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Param('version', ParseIntPipe) version: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documents.restoreVersion(
      projectId,
      documentId,
      version,
      req.user.id,
    );
  }

  @Delete(':documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documents.removeDocument(projectId, documentId, req.user.id);
  }

  @Get(':documentId/shares')
  listShares(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documents.listDocumentShares(
      projectId,
      documentId,
      req.user.id,
    );
  }

  @Post(':documentId/shares')
  createShare(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Body() dto: ShareDocumentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documents.createDocumentShare(
      projectId,
      documentId,
      dto,
      req.user.id,
    );
  }

  @Delete(':documentId/shares/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeShare(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Param('userId') targetUserId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.documents.removeDocumentShare(
      projectId,
      documentId,
      targetUserId,
      req.user.id,
    );
  }
}
