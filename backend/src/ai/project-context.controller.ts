import {
  Controller,
  Get,
  Param,
  Query,
  Res,
  UseGuards,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';
import { AiService } from './ai.service';

@Controller('api/projects/:projectId/context')
@RequireModule('project_context')
export class ProjectContextController {
  constructor(
    private readonly aiService: AiService,
    private readonly jwtService: JwtService,
  ) {}

  @Get(':docKey')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  getContextDoc(
    @Param('projectId') projectId: string,
    @Param('docKey') docKey: string,
  ) {
    return this.aiService.getContextDoc(projectId, docKey);
  }

  @Get(':docKey/stream')
  async streamLearnContext(
    @Param('projectId') projectId: string,
    @Param('docKey') docKey: string,
    @Query('token') token: string,
    @Res() res: Response,
  ) {
    if (!token) {
      throw new UnauthorizedException('Token query parameter is required');
    }

    try {
      this.jwtService.verify(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const keepalive = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15000);

    try {
      for await (const event of this.aiService.streamLearnContext(
        projectId,
        docKey,
      )) {
        if (event.type === 'tool_call') {
          res.write(
            `data: ${JSON.stringify({ tool_call: { name: event.name, input: event.input } })}\n\n`,
          );
        } else if (event.type === 'tool_progress') {
          res.write(
            `data: ${JSON.stringify({ tool_progress: { toolName: event.toolName, content: event.content } })}\n\n`,
          );
        } else if (event.type === 'saved') {
          res.write(
            `data: ${JSON.stringify({ saved: { docKey: event.docKey, path: event.path, content: event.content } })}\n\n`,
          );
        } else if (event.type === 'text') {
          res.write(`data: ${JSON.stringify({ content: event.content })}\n\n`);
        }
      }

      res.write(`event: done\ndata: {}\n\n`);
    } catch (err) {
      res.write(
        `event: error\ndata: ${JSON.stringify({ message: err instanceof Error ? err.message : 'Stream failed' })}\n\n`,
      );
    } finally {
      clearInterval(keepalive);
      res.end();
    }
  }
}
