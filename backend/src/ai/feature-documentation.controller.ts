import {
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';
import { FeatureDocumentationService } from './feature-documentation.service';
import * as path from 'path';
import * as fs from 'fs';

@Controller('api/projects/:projectId/features/document')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
@RequireModule('project_context')
export class FeatureDocumentationController {
  constructor(private readonly docService: FeatureDocumentationService) {}

  @Get('progress')
  getProgress(@Param('projectId') projectId: string) {
    const progress = this.docService.getProgress(projectId);
    return progress ?? { status: 'idle' };
  }

  @Post('start')
  start(@Param('projectId') projectId: string) {
    const result = this.docService.start(projectId);
    return { result };
  }

  @Post('cancel')
  cancel(@Param('projectId') projectId: string) {
    this.docService.cancel(projectId);
    return { result: 'cancelled' };
  }

  @Get('doc')
  getDoc(
    @Param('projectId') projectId: string,
    @Query('path') relPath: string,
  ) {
    if (!relPath)
      throw new NotFoundException('path query parameter is required');
    const wsRoot = this.docService.getWorkspaceRoot(projectId);
    const absPath = path.resolve(wsRoot, relPath);
    if (absPath !== wsRoot && !absPath.startsWith(wsRoot + path.sep)) {
      throw new NotFoundException('Invalid path');
    }
    if (!fs.existsSync(absPath)) {
      throw new NotFoundException('Document not found');
    }
    return { content: fs.readFileSync(absPath, 'utf-8'), path: relPath };
  }
}
