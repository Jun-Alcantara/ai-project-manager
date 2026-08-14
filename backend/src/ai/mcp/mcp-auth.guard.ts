import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Project } from '../../entities/project.entity';
import { ProjectMember } from '../../entities/project-member.entity';
import { TokenService } from './token.service';

/**
 * Authenticates an MCP request and resolves *who* is calling.
 *
 * Account tokens authorize by project membership, so the old "this token was
 * issued for a different project" failure — and the second table scan that
 * produced its error message — no longer exist for them. Project tokens stay
 * supported for one release: they authorize only the project they were issued
 * for, and `request.tokenKind` lets routes tell the two apart.
 */
@Injectable()
export class McpAuthGuard implements CanActivate {
  constructor(
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(ProjectMember)
    private readonly memberRepo: Repository<ProjectMember>,
    private readonly tokenService: TokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const projectId: string | undefined = request.params?.projectId;

    const raw = this.tokenService.extractBearer(request.headers.authorization);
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
            'Invalid token: no active token matches. It may have been revoked, or only partially copied.',
          );
      }
    }

    request.userId = resolved.userId;
    request.tokenKind = resolved.kind;
    request.tokenId = resolved.tokenId;
    // Carried through to anything the caller writes, so a comment posted by an
    // agent can say which agent it was.
    request.tokenName = resolved.tokenName;
    // Only set for legacy project-scoped tokens; the account-scoped endpoint
    // uses it as a ceiling on what the session may reach.
    request.tokenProjectId =
      resolved.kind === 'project' ? resolved.projectId : undefined;

    // Routes that aren't scoped to a project (token introspection, project
    // listing) are authenticated at this point.
    if (!projectId) return true;

    if (resolved.kind === 'project' && resolved.projectId !== projectId) {
      const owner = await this.projectRepo.findOne({
        where: { id: resolved.projectId },
      });
      throw new UnauthorizedException(
        `This project-scoped token belongs to "${owner?.name ?? 'another project'}" (${resolved.projectId}), ` +
          `but the request is for project ${projectId}. Use an account token (Settings → MCP) to reach every project you're a member of.`,
      );
    }

    const project = await this.projectRepo.findOne({
      where: { id: projectId },
    });
    const member = project
      ? await this.memberRepo.findOne({
          where: { projectId, userId: resolved.userId },
        })
      : null;

    // Don't distinguish "no such project" from "you're not a member of it".
    if (!project || !member) {
      throw new UnauthorizedException(
        "Project not found, or this token's account is not a member of it.",
      );
    }

    request.project = project;
    request.projectRole = member.role;
    return true;
  }
}
