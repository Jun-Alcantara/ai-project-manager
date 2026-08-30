import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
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
import { FoldersService } from './folders.service';
import {
  CreateFolderDto,
  ShareFolderDto,
  UpdateFolderDto,
} from './dto/documents.dto';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

/**
 * Folder routes live under the longer literal prefix `.../documents/folders`,
 * while documents use `.../documents/:documentId`. Express matches routes in
 * registration order, so this controller must be registered BEFORE
 * DocumentsController or a GET to `/documents/folders` would be captured by
 * `:documentId` with documentId = 'folders'.
 */
@Controller('api/projects/:projectId/documents/folders')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
@RequireModule('documents')
export class FoldersController {
  constructor(private readonly folders: FoldersService) {}

  @Get()
  list(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.folders.listFolders(projectId, req.user.id);
  }

  @Post()
  create(
    @Param('projectId') projectId: string,
    @Body() dto: CreateFolderDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.folders.createFolder(projectId, dto, req.user.id);
  }

  @Patch(':folderId')
  update(
    @Param('projectId') projectId: string,
    @Param('folderId') folderId: string,
    @Body() dto: UpdateFolderDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.folders.updateFolder(projectId, folderId, dto, req.user.id);
  }

  @Delete(':folderId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('projectId') projectId: string,
    @Param('folderId') folderId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.folders.removeFolder(projectId, folderId, req.user.id);
  }

  @Get(':folderId/shares')
  listShares(
    @Param('projectId') projectId: string,
    @Param('folderId') folderId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.folders.listFolderShares(projectId, folderId, req.user.id);
  }

  @Post(':folderId/shares')
  createShare(
    @Param('projectId') projectId: string,
    @Param('folderId') folderId: string,
    @Body() dto: ShareFolderDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.folders.createFolderShare(projectId, folderId, dto, req.user.id);
  }

  @Delete(':folderId/shares/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeShare(
    @Param('projectId') projectId: string,
    @Param('folderId') folderId: string,
    @Param('userId') targetUserId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.folders.removeFolderShare(
      projectId,
      folderId,
      targetUserId,
      req.user.id,
    );
  }
}
