import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  Query,
  Req,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../../roles/module-access.guard';
import { RequireModule } from '../../roles/require-module.decorator';
import { ProjectApiToken } from '../../entities/project-api-token.entity';
import { McpAuthGuard } from './mcp-auth.guard';
import { McpService } from './mcp.service';
import { generateToken } from './token.service';
import { CreateTokenDto } from './dto/create-token.dto';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
  project?: { id: string; name: string; description: string | null };
  userId?: string;
  tokenKind?: 'user' | 'project';
  tokenName?: string;
}

interface McpSession {
  res: Response;
  project: { id: string; name: string; description: string | null };
  userId: string;
  /** Name of the token the session authenticated with — the agent's name. */
  tokenName: string | null;
}

const sessions = new Map<string, McpSession>();

@Controller('api/projects/:projectId/mcp')
@RequireModule('agent_connection')
export class McpController {
  constructor(
    @InjectRepository(ProjectApiToken)
    private readonly tokenRepo: Repository<ProjectApiToken>,
    private readonly mcpService: McpService,
  ) {}

  @Get('tokens')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  async listTokens(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.tokenRepo.find({
      where: { projectId },
      select: {
        id: true,
        name: true,
        tokenPrefix: true,
        lastUsedAt: true,
        createdAt: true,
      },
      order: { createdAt: 'DESC' },
    });
  }

  @Post('tokens')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  @HttpCode(HttpStatus.CREATED)
  async createToken(
    @Param('projectId') projectId: string,
    @Body() dto: CreateTokenDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const { raw, prefix, hash } = generateToken();
    const tokenHash = await hash;

    const token = this.tokenRepo.create({
      projectId,
      userId: req.user.id,
      name: dto.name,
      tokenHash,
      tokenPrefix: prefix,
    });
    await this.tokenRepo.save(token);

    return {
      id: token.id,
      name: token.name,
      token: raw,
      createdAt: token.createdAt,
    };
  }

  @Delete('tokens/:tokenId')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeToken(
    @Param('projectId') projectId: string,
    @Param('tokenId') tokenId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.tokenRepo.delete({ id: tokenId, projectId });
  }

  @Get('sse')
  @UseGuards(McpAuthGuard)
  async sse(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
  ) {
    const sessionId = randomBytes(16).toString('hex');
    const endpointUrl = `/api/projects/${projectId}/mcp/messages?sessionId=${sessionId}`;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    res.write(`event: endpoint\ndata: ${endpointUrl}\n\n`);

    sessions.set(sessionId, {
      res,
      project: req.project as McpSession['project'],
      userId: req.userId!,
      tokenName: req.tokenName ?? null,
    });

    const keepalive = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(keepalive);
      sessions.delete(sessionId);
    });
  }

  @Post('messages')
  async messages(
    @Param('projectId') projectId: string,
    @Query('sessionId') sessionId: string,
    @Body()
    body: {
      jsonrpc: string;
      id?: number | string;
      method: string;
      params?: Record<string, unknown>;
    },
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
  ) {
    const session = sessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }

    if (!body.jsonrpc || !body.method) {
      res.status(400).json({ error: 'Invalid JSON-RPC message' });
      return;
    }

    const response = await this.mcpService.processMessage(
      { jsonrpc: '2.0', id: body.id, method: body.method, params: body.params },
      session.project,
      session.userId,
      session.tokenName,
    );

    session.res.write(`event: message\ndata: ${JSON.stringify(response)}\n\n`);

    res.status(202).json({});
  }
}
