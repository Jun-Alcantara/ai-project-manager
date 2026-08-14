import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Req,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';
import { RolesService } from '../roles/roles.service';
import type { ModuleKey } from '../common/modules';
import { MODULES } from '../common/modules';
import { AiService } from './ai.service';
import { AgentsService } from './agents/agents.service';
import {
  CreateSessionDto,
  UpdateSessionDto,
  CreateAgentDto,
  UpdateAgentDto,
  SaveFileDto,
} from './dto/chat.dto';

@Controller('api/projects/:projectId')
@RequireModule('chat')
export class ChatController {
  constructor(
    private readonly aiService: AiService,
    private readonly agentsService: AgentsService,
    private readonly jwtService: JwtService,
    private readonly rolesService: RolesService,
  ) {}

  /**
   * SSE endpoints authenticate off a query parameter — EventSource cannot send
   * an Authorization header — so they miss the guards entirely. They get the
   * same two checks by hand: the token is real, and the role behind it may open
   * this module. Each stream names its own module, since Chat, OpenCode and
   * Claude Code are three separate grants that happen to share a controller.
   */
  private async authorizeStream(
    token: string,
    module: ModuleKey,
  ): Promise<void> {
    if (!token) {
      throw new UnauthorizedException('Token query parameter is required');
    }

    let payload: { sub: string };
    try {
      payload = this.jwtService.verify<{ sub: string }>(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    const role = await this.rolesService.loadUserRole(payload.sub);
    if (!this.rolesService.permissionsFor(role).includes(module)) {
      const label =
        MODULES.find((entry) => entry.key === module)?.label ?? module;
      throw new ForbiddenException(
        `Your role does not have access to ${label}.`,
      );
    }
  }

  @Post('chat/sessions')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  async createSession(
    @Param('projectId') projectId: string,
    @Body() dto: CreateSessionDto,
  ) {
    return this.aiService.createSession(projectId, dto.title, dto.agentId);
  }

  @Get('chat/agents')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  async listAgents(@Param('projectId') projectId: string) {
    return this.aiService.listAgents(projectId);
  }

  @Post('chat/agents')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  @HttpCode(HttpStatus.CREATED)
  async createAgent(
    @Param('projectId') projectId: string,
    @Body() dto: CreateAgentDto,
  ) {
    return this.agentsService.create(
      {
        name: dto.name,
        description: dto.description,
        systemPromptTemplate: dto.systemPromptTemplate,
        toolNames: dto.toolNames,
      },
      projectId,
    );
  }

  @Put('chat/agents/:agentId')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  async updateAgent(
    @Param('projectId') projectId: string,
    @Param('agentId') agentId: string,
    @Body() dto: UpdateAgentDto,
  ) {
    return this.agentsService.update(agentId, dto);
  }

  @Delete('chat/agents/:agentId')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteAgent(
    @Param('projectId') projectId: string,
    @Param('agentId') agentId: string,
  ) {
    await this.agentsService.deactivate(agentId);
  }

  @Get('chat/sessions')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  async listSessions(@Param('projectId') projectId: string) {
    return this.aiService.getSessions(projectId);
  }

  @Patch('chat/sessions/:sessionId')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  async updateSession(
    @Param('projectId') projectId: string,
    @Param('sessionId') sessionId: string,
    @Body() dto: UpdateSessionDto,
  ) {
    return this.aiService.updateSessionAgent(sessionId, projectId, dto.agentId);
  }

  @Get('chat/sessions/:sessionId')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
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
    await this.authorizeStream(token, 'chat');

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
      for await (const event of this.aiService.streamChat(
        sessionId,
        projectId,
        message,
      )) {
        if (event.type === 'tool_call') {
          res.write(
            `data: ${JSON.stringify({ tool_call: { name: event.name, input: event.input } })}\n\n`,
          );
        } else if (event.type === 'tool_progress') {
          res.write(
            `data: ${JSON.stringify({ tool_progress: { toolName: event.toolName, content: event.content } })}\n\n`,
          );
        } else if (event.type === 'title') {
          res.write(`data: ${JSON.stringify({ title: event.content })}\n\n`);
        } else {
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

  @Post('files')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  @HttpCode(HttpStatus.OK)
  saveFile(@Param('projectId') projectId: string, @Body() dto: SaveFileDto) {
    return this.aiService.saveFile(projectId, dto.path, dto.content);
  }

  @Get('opencode/stream')
  async streamOpenCode(
    @Param('projectId') projectId: string,
    @Query('message') message: string,
    @Query('token') token: string,
    @Res() res: Response,
  ) {
    await this.authorizeStream(token, 'opencode');

    if (!message) {
      res.status(400).json({ error: 'message is required' });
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
      for await (const event of this.aiService.streamOpenCode(
        projectId,
        message,
      )) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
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

  @Get('claude-code/stream')
  async streamClaudeCode(
    @Param('projectId') projectId: string,
    @Query('message') message: string,
    @Query('token') token: string,
    @Res() res: Response,
  ) {
    await this.authorizeStream(token, 'claude_code');

    if (!message) {
      res.status(400).json({ error: 'message is required' });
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
      for await (const event of this.aiService.streamClaudeCode(
        projectId,
        message,
      )) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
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
