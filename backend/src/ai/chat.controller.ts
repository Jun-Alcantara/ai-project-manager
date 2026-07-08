import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Query,
  Req,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AiService } from './ai.service';
import { CreateSessionDto, SaveFileDto } from './dto/chat.dto';

@Controller('api/projects/:projectId')
export class ChatController {
  constructor(
    private readonly aiService: AiService,
    private readonly jwtService: JwtService,
  ) {}

  @Post('chat/sessions')
  @UseGuards(JwtAuthGuard)
  async createSession(
    @Param('projectId') projectId: string,
    @Body() dto: CreateSessionDto,
  ) {
    return this.aiService.createSession(projectId, dto.title);
  }

  @Get('chat/sessions')
  @UseGuards(JwtAuthGuard)
  async listSessions(@Param('projectId') projectId: string) {
    return this.aiService.getSessions(projectId);
  }

  @Get('chat/sessions/:sessionId')
  @UseGuards(JwtAuthGuard)
  async getSession(
    @Param('projectId') projectId: string,
    @Param('sessionId') sessionId: string,
  ) {
    const session = await this.aiService.getSession(sessionId, projectId);
    const messages = await this.aiService.getMessages(sessionId);
    return { ...session, messages };
  }

  @Get('chat/stream')
  async streamChat(
    @Param('projectId') projectId: string,
    @Query('sessionId') sessionId: string,
    @Query('message') message: string,
    @Query('token') token: string,
    @Req() req: Request,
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

    if (!sessionId || !message) {
      res.status(400).json({ error: 'sessionId and message are required' });
      return;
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
      for await (const chunk of this.aiService.streamChat(
        sessionId,
        projectId,
        message,
      )) {
        const lines = chunk.split('\n');
        for (const line of lines) {
          if (line.trim()) {
            res.write(`data: ${JSON.stringify({ content: line })}\n\n`);
          }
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

  @Post('files')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  saveFile(@Param('projectId') projectId: string, @Body() dto: SaveFileDto) {
    return this.aiService.saveFile(projectId, dto.path, dto.content);
  }
}
