import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
  UnauthorizedException,
  NotFoundException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CloneService, type CloneSession } from './clone.service';
import { ProjectsService } from './projects.service';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

@Controller('api/projects')
export class CloneController {
  constructor(
    private readonly cloneService: CloneService,
    private readonly projectsService: ProjectsService,
    private readonly jwtService: JwtService,
  ) {}

  @UseGuards(JwtAuthGuard)
  @Post(':id/clone')
  startClone(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<CloneSession> {
    return this.cloneService.startClone(id, req.user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/clone/status')
  getStatus(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ): CloneSession | null {
    return this.cloneService.getSession(id);
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/clone/cancel')
  cancelClone(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ): { cancelled: boolean } {
    this.cloneService.cancelClone(id);
    return { cancelled: true };
  }

  @Get(':id/clone/stream')
  async cloneStream(
    @Param('id') id: string,
    @Query('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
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

    try {
      await this.projectsService.findOne(id, userId);
    } catch {
      throw new NotFoundException('Project not found');
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const unsubscribe = this.cloneService.subscribe(id, (event) => {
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
