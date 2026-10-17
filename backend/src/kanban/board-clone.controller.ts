import {
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';
import { RolesService } from '../roles/roles.service';
import { ProjectsService } from '../projects/projects.service';
import {
  BoardCloneService,
  type BoardCloneStatusView,
} from '../projects/board-clone.service';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

/**
 * Per-board clone: `<base>/boards/<boardId>/<folder>` for each linked
 * repository. Guards sit on each route rather than the class because the SSE
 * stream authenticates with `?token=` (EventSource cannot send headers).
 *
 * Start and cancel are owner-only behind General Settings, the same rule as
 * `PUT .../repositories`; status and stream are open to any project member.
 */
@Controller('api/projects/:projectId/kanban/boards/:boardId/clone')
export class BoardCloneController {
  constructor(
    private readonly boardClone: BoardCloneService,
    private readonly projectsService: ProjectsService,
    private readonly rolesService: RolesService,
    private readonly jwtService: JwtService,
  ) {}

  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  @RequireModule('general_settings')
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  async start(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<BoardCloneStatusView> {
    await this.projectsService.findOneAsOwner(projectId, req.user.id);
    await this.boardClone.findBoardInProject(projectId, boardId);
    return this.boardClone.startClone(projectId, boardId);
  }

  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  @RequireModule('kanban')
  @Get('status')
  async status(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<BoardCloneStatusView> {
    await this.projectsService.findOne(projectId, req.user.id);
    await this.boardClone.findBoardInProject(projectId, boardId);
    return this.boardClone.getStatus(boardId);
  }

  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  @RequireModule('general_settings')
  @Post('cancel')
  @HttpCode(HttpStatus.OK)
  async cancel(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ cancelled: boolean }> {
    await this.projectsService.findOneAsOwner(projectId, req.user.id);
    await this.boardClone.findBoardInProject(projectId, boardId);
    return this.boardClone.cancelClone(boardId);
  }

  @Get('stream')
  async stream(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Query('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    if (!token) {
      throw new UnauthorizedException('Token query parameter is required');
    }

    let userId: string;
    try {
      const payload = this.jwtService.verify<{ sub: string; email: string }>(
        token,
      );
      userId = payload.sub;
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    // The same module rule the status route gets from ModuleAccessGuard.
    const role = await this.rolesService.loadUserRole(userId);
    if (!this.rolesService.permissionsFor(role).includes('kanban')) {
      throw new ForbiddenException('Your role does not have access to Kanban.');
    }

    try {
      await this.projectsService.findOne(projectId, userId);
    } catch {
      throw new NotFoundException('Project not found');
    }
    await this.boardClone.findBoardInProject(projectId, boardId);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const unsubscribe = this.boardClone.subscribe(boardId, (event) => {
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    });

    const interval = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15000);

    req.on('close', () => {
      unsubscribe();
      clearInterval(interval);
    });
  }
}
