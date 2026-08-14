import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { McpAuthGuard } from './mcp-auth.guard';
import { McpService, type AccountSession } from './mcp.service';
import { normalizeWorkspacePath } from './workspace-links.service';

interface AuthenticatedRequest extends Request {
  userId?: string;
  tokenKind?: 'user' | 'project';
  tokenName?: string;
}

interface Session extends AccountSession {
  res: Response;
}

/**
 * Account-scoped MCP transport.
 *
 * The project-scoped endpoint requires a project id in the URL, which means a
 * client must already know one before it can ask anything — the copy-a-UUID
 * problem. Here the caller is a user, the working directory is declared at
 * connect time, and the project is resolved from the workspace link.
 *
 * Sessions are in-process, same as the project-scoped endpoint. That does not
 * survive a restart or a second instance; moving them out is part of the
 * transport work in phase 2.
 */
@Controller('api/mcp')
export class McpAccountController {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly mcpService: McpService) {}

  @Get('sse')
  @UseGuards(McpAuthGuard)
  sse(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Query('workspace') workspace?: string,
    @Query('remote') remote?: string,
    @Query('host') host?: string,
  ) {
    const sessionId = randomBytes(16).toString('hex');

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    res.write(`event: endpoint\ndata: /api/mcp/messages?sessionId=${sessionId}\n\n`);

    this.sessions.set(sessionId, {
      res,
      userId: req.userId!,
      tokenName: req.tokenName ?? null,
      workspacePath: workspace ? normalizeWorkspacePath(workspace) || null : null,
      gitRemote: remote?.trim() || null,
      hostLabel: host?.trim() || null,
      // A legacy project token keeps its ceiling: the guard resolved it, and
      // McpService refuses to reach past the project it was issued for.
      pinnedProjectId:
        req.tokenKind === 'project'
          ? (req as AuthenticatedRequest & { tokenProjectId?: string })
              .tokenProjectId
          : undefined,
    });

    const keepalive = setInterval(() => res.write(': keepalive\n\n'), 15000);
    req.on('close', () => {
      clearInterval(keepalive);
      this.sessions.delete(sessionId);
    });
  }

  @Post('messages')
  async messages(
    @Query('sessionId') sessionId: string,
    @Body()
    body: {
      jsonrpc: string;
      id?: number | string;
      method: string;
      params?: Record<string, unknown>;
    },
    @Res() res: Response,
  ) {
    const session = this.sessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    if (!body.jsonrpc || !body.method) {
      res.status(400).json({ error: 'Invalid JSON-RPC message' });
      return;
    }

    const response = await this.mcpService.processAccountMessage(
      { jsonrpc: '2.0', id: body.id, method: body.method, params: body.params },
      session,
    );

    session.res.write(`event: message\ndata: ${JSON.stringify(response)}\n\n`);

    // Linking changes which tools exist. Tell the client rather than letting it
    // discover the kanban tools on its next unrelated list.
    const toolName = (body.params as { name?: string } | undefined)?.name;
    if (toolName === 'link_project' || toolName === 'unlink_project') {
      session.res.write(
        `event: message\ndata: ${JSON.stringify({
          jsonrpc: '2.0',
          method: 'notifications/tools/list_changed',
        })}\n\n`,
      );
    }

    res.status(202).json({});
  }
}
