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
  BadRequestException,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { isUUID } from 'class-validator';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';
import { RolesService } from '../roles/roles.service';
import type { ModuleKey } from '../common/modules';
import { MODULES } from '../common/modules';
import { AiService } from './ai.service';
import { AgentsService } from './agents/agents.service';
import { PageContextService } from './page-context.service';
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
    private readonly pageContextService: PageContextService,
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
  ): Promise<string> {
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

    return payload.sub;
  }

  @Post('chat/sessions')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  async createSession(
    @Param('projectId') projectId: string,
    @Body() dto: CreateSessionDto,
  ) {
    // 404 when `boardId` is not a board of this project.
    return this.aiService.createSession(
      projectId,
      dto.boardId,
      dto.title,
      dto.agentId,
      dto.source,
    );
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
  async listSessions(
    @Param('projectId') projectId: string,
    @Query('boardId') boardId?: string,
  ) {
    // `none` lists the sessions with no board — their board was deleted
    // (ON DELETE SET NULL) or the backfill had none to give. The chat page
    // shows them read-only, so that history stays reachable.
    if (boardId === undefined || boardId === '') {
      return this.aiService.getSessions(projectId);
    }
    if (boardId === 'none') {
      return this.aiService.getSessions(projectId, null);
    }
    if (!isUUID(boardId)) {
      throw new BadRequestException('boardId must be a UUID or "none"');
    }
    return this.aiService.getSessions(projectId, boardId);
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
    @Query('path') path: string,
    @Query('taskId') taskId: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const userId = await this.authorizeStream(token, 'chat');

    if (!sessionId || !message) {
      res.status(400).json({ error: 'sessionId and message are required' });
      return;
    }

    // What the user is looking at, resolved server-side from the pathname. Only
    // the chat widget sends it; the full chat page has no page to speak of.
    const pageContext = await this.pageContextService.build(
      projectId,
      userId,
      path,
      taskId,
    );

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
        null,
        pageContext,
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
    return this.aiService.saveFile(
      projectId,
      dto.boardId,
      dto.path,
      dto.content,
    );
  }
}
