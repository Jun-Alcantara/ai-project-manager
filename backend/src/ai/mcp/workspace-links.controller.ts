import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../../roles/module-access.guard';
import { RequireModule } from '../../roles/require-module.decorator';
import { WorkspaceLink } from '../../entities/workspace-link.entity';
import { User } from '../../entities/user.entity';
import { WorkspaceLinksService } from './workspace-links.service';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

/**
 * The directories connected to a project, for the project's settings page.
 *
 * These rows hold users' local filesystem paths, so the UI states that plainly
 * and every member can remove one — a link is a connection to the project, not
 * private data of whoever made it.
 */
@Controller('api/projects/:projectId/workspace-links')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
@RequireModule('agent_connection')
export class WorkspaceLinksController {
  constructor(
    private readonly workspaceLinks: WorkspaceLinksService,
    @InjectRepository(WorkspaceLink)
    private readonly linkRepo: Repository<WorkspaceLink>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  @Get()
  async list(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const links = await this.workspaceLinks.listForProject(
      projectId,
      req.user.id,
    );
    if (links.length === 0) return [];

    const users = await this.userRepo.findBy({
      id: In([...new Set(links.map((l) => l.userId))]),
    });
    const emailById = new Map(users.map((u) => [u.id, u.email]));

    return links.map((link) => ({
      id: link.id,
      workspacePath: link.workspacePath,
      gitRemote: link.gitRemote,
      hostLabel: link.hostLabel,
      lastSeenAt: link.lastSeenAt,
      createdAt: link.createdAt,
      userId: link.userId,
      userEmail: emailById.get(link.userId) ?? null,
      isMine: link.userId === req.user.id,
    }));
  }

  @Delete(':linkId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('projectId') projectId: string,
    @Param('linkId') linkId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    if (!(await this.workspaceLinks.isMember(projectId, req.user.id))) {
      throw new NotFoundException('Project not found');
    }
    const result = await this.linkRepo.delete({ id: linkId, projectId });
    if ((result.affected ?? 0) === 0) {
      throw new NotFoundException('Connected directory not found');
    }
  }
}
