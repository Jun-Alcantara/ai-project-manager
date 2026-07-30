import { Controller, Get, Req, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Project } from '../../entities/project.entity';
import { ProjectMember } from '../../entities/project-member.entity';
import { User } from '../../entities/user.entity';
import { TokenService } from './token.service';

/**
 * Token introspection, independent of any project.
 *
 * For an account token this answers "who is this, and what can they reach?" —
 * which is what lets a client offer projects by name. For a legacy
 * project-scoped token it still reports the project the token is pinned to,
 * since that pairing is otherwise indistinguishable from a bad token.
 */
@Controller('api/mcp')
export class McpTokenController {
  constructor(
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(ProjectMember)
    private readonly memberRepo: Repository<ProjectMember>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly tokenService: TokenService,
  ) {}

  @Get('whoami')
  async whoami(@Req() req: Request) {
    const raw = this.tokenService.extractBearer(req.headers.authorization);
    if (!raw) {
      throw new UnauthorizedException(
        'Missing or invalid Authorization header',
      );
    }

    const resolved = await this.tokenService.resolve(raw);

    if ('reason' in resolved) {
      switch (resolved.reason) {
        case 'malformed':
          throw new UnauthorizedException(
            'Invalid token format: expected a token starting with "ppt_"',
          );
        case 'revoked':
          throw new UnauthorizedException(
            `This token was revoked on ${resolved.revokedAt.toISOString()}. Create a new one in the web app (Settings → MCP).`,
          );
        default:
          throw new UnauthorizedException(
            'Token not recognised: it does not match any active token. It may have been revoked, or only partially copied.',
          );
      }
    }

    const user = await this.userRepo.findOne({
      where: { id: resolved.userId },
    });
    const memberships = await this.memberRepo.count({
      where: { userId: resolved.userId },
    });

    const base = {
      valid: true,
      scope: resolved.kind,
      userId: resolved.userId,
      email: user?.email ?? null,
      projectCount: memberships,
      tokenId: resolved.tokenId,
      tokenName: resolved.tokenName,
      createdAt: resolved.createdAt,
      lastUsedAt: resolved.lastUsedAt,
    };

    if (resolved.kind === 'user') return base;

    const project = await this.projectRepo.findOne({
      where: { id: resolved.projectId },
    });
    return {
      ...base,
      projectId: resolved.projectId,
      projectName: project?.name ?? null,
      deprecated:
        'Project-scoped tokens are deprecated. An account token (Settings → MCP) reaches every project you belong to.',
    };
  }
}
