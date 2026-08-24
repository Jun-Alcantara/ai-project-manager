import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { ProjectsService } from '../projects/projects.service';
import { RealtimeService } from './realtime.service';
import { openSseStream, verifyStreamToken } from './sse';

/**
 * The push channel behind a kanban board: one stream per open board, carrying
 * every comment written on any of its tasks.
 */
@Controller('api/projects/:projectId/kanban/boards/:boardId')
export class RealtimeController {
  constructor(
    private readonly jwtService: JwtService,
    private readonly projectsService: ProjectsService,
    private readonly realtime: RealtimeService,
  ) {}

  @Get('events')
  async streamBoard(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Query('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const userId = verifyStreamToken(this.jwtService, token);
    // Membership check. Throws NotFound for a project the caller cannot see,
    // which is what stops the stream being a way around the board's own guard.
    await this.projectsService.findOne(projectId, userId);

    openSseStream(req, res, (send) =>
      this.realtime.subscribeToBoard(boardId, send),
    );
  }
}
