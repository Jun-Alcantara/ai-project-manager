import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { ProjectApiToken } from '../../entities/project-api-token.entity';
import { Project } from '../../entities/project.entity';

@Injectable()
export class McpAuthGuard implements CanActivate {
  constructor(
    @InjectRepository(ProjectApiToken)
    private readonly tokenRepo: Repository<ProjectApiToken>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const projectId = request.params.projectId;

    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing or invalid Authorization header');
    }

    const rawToken = authHeader.slice(7);
    if (!rawToken.startsWith('ppt_')) {
      throw new UnauthorizedException('Invalid token format');
    }

    const tokenPrefix = rawToken.slice(0, 14);
    const tokens = await this.tokenRepo.find({
      where: { projectId, tokenPrefix },
    });

    let matchedToken: ProjectApiToken | null = null;
    for (const token of tokens) {
      if (await bcrypt.compare(rawToken, token.tokenHash)) {
        matchedToken = token;
        break;
      }
    }

    if (!matchedToken) {
      // The token may be valid, just issued for a different project. Say so —
      // otherwise a mismatched pairing is indistinguishable from a bad token.
      const elsewhere = await this.tokenRepo.find({ where: { tokenPrefix } });
      for (const token of elsewhere) {
        if (await bcrypt.compare(rawToken, token.tokenHash)) {
          const owner = await this.projectRepo.findOne({
            where: { id: token.projectId },
          });
          throw new UnauthorizedException(
            `Token belongs to a different project: "${owner?.name ?? 'unknown'}" (${token.projectId}). ` +
              `This request is for project ${projectId}. Link that project instead, or create a token for this one.`,
          );
        }
      }

      throw new UnauthorizedException(
        'Invalid token: no active token matches. It may have been revoked, or only partially copied.',
      );
    }

    matchedToken.lastUsedAt = new Date();
    await this.tokenRepo.save(matchedToken);

    const project = await this.projectRepo.findOne({ where: { id: projectId } });
    if (!project) {
      throw new UnauthorizedException('Project not found');
    }

    request.project = project;
    request.userId = matchedToken.userId;
    return true;
  }
}
