import { Controller, Get, Req, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { ProjectApiToken } from '../../entities/project-api-token.entity';
import { Project } from '../../entities/project.entity';

/**
 * Project-agnostic token introspection.
 *
 * The MCP endpoints are scoped to a project, so a token that belongs to a
 * *different* project fails there with a bare 401 — indistinguishable from an
 * expired or mistyped one. This resolves the token on its own so clients can
 * say which project it actually belongs to.
 */
@Controller('api/mcp')
export class McpTokenController {
  constructor(
    @InjectRepository(ProjectApiToken)
    private readonly tokenRepo: Repository<ProjectApiToken>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
  ) {}

  @Get('whoami')
  async whoami(@Req() req: Request) {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing or invalid Authorization header');
    }

    const rawToken = authHeader.slice(7);
    if (!rawToken.startsWith('ppt_')) {
      throw new UnauthorizedException(
        'Invalid token format: expected a token starting with "ppt_"',
      );
    }

    const candidates = await this.tokenRepo.find({
      where: { tokenPrefix: rawToken.slice(0, 14) },
    });

    for (const token of candidates) {
      if (await bcrypt.compare(rawToken, token.tokenHash)) {
        const project = await this.projectRepo.findOne({
          where: { id: token.projectId },
        });
        return {
          valid: true,
          projectId: token.projectId,
          projectName: project?.name ?? null,
          tokenId: token.id,
          tokenName: token.name,
          createdAt: token.createdAt,
          lastUsedAt: token.lastUsedAt,
        };
      }
    }

    throw new UnauthorizedException(
      'Token not recognised: it does not match any active token. It may have been revoked, or only partially copied.',
    );
  }
}
