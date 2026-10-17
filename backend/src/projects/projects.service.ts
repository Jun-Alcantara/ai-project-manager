import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { Project } from '../entities/project.entity';
import { ProjectRepository } from '../entities/project-repository.entity';
import {
  ProjectMember,
  type ProjectMemberRole,
} from '../entities/project-member.entity';
import { Repository as RepoEntity } from '../entities/repository.entity';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { SetProjectRepositoriesDto } from './dto/set-project-repositories.dto';
import { RolesService } from '../roles/roles.service';
import { BoardWorkspaces } from './board-workspaces';

@Injectable()
export class ProjectsService implements OnModuleInit {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(ProjectRepository)
    private readonly projectRepoLinkRepo: Repository<ProjectRepository>,
    @InjectRepository(RepoEntity)
    private readonly repositoryRepo: Repository<RepoEntity>,
    @InjectRepository(ProjectMember)
    private readonly memberRepo: Repository<ProjectMember>,
    private readonly rolesService: RolesService,
    private readonly boardClone: BoardWorkspaces,
  ) {}

  /**
   * Projects created before membership existed have no owner row. Backfill one
   * from `projects.userId` on boot so their creators keep access.
   */
  async onModuleInit(): Promise<void> {
    try {
      await this.memberRepo.query(`
        INSERT INTO project_members ("projectId", "userId", role)
        SELECT p.id, p."userId", 'owner'
        FROM projects p
        WHERE NOT EXISTS (
          SELECT 1 FROM project_members m
          WHERE m."projectId" = p.id AND m."userId" = p."userId"
        )
      `);
    } catch (error) {
      this.logger.warn(
        `Could not backfill project owner memberships: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async findAllByUser(userId: string): Promise<Project[]> {
    return this.projectRepo
      .createQueryBuilder('project')
      .innerJoin(
        ProjectMember,
        'member',
        'member."projectId" = project.id AND member."userId" = :userId',
        { userId },
      )
      .orderBy('project.createdAt', 'DESC')
      .getMany();
  }

  /** Access check for any project member (owner included). */
  async findOne(id: string, userId: string): Promise<Project> {
    const project = await this.projectRepo.findOne({ where: { id } });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const role = await this.getRole(id, userId);
    if (!role) {
      // Don't leak the existence of projects the user isn't a member of.
      throw new NotFoundException('Project not found');
    }

    return project;
  }

  async getRole(
    projectId: string,
    userId: string,
  ): Promise<ProjectMemberRole | null> {
    const member = await this.memberRepo.findOne({
      where: { projectId, userId },
    });
    return member?.role ?? null;
  }

  /**
   * Access check for owner-only operations. A Super Admin passes without being
   * a project owner — the global role is the higher authority, and requiring
   * both would mean an admin cannot fix a project they were invited into.
   */
  async findOneAsOwner(id: string, userId: string): Promise<Project> {
    const project = await this.findOne(id, userId);

    if (
      this.rolesService.isSuperAdmin(
        await this.rolesService.loadUserRole(userId),
      )
    ) {
      return project;
    }

    const role = await this.getRole(id, userId);
    if (role !== 'owner') {
      throw new ForbiddenException(
        'Only project owners can perform this action',
      );
    }
    return project;
  }

  async create(dto: CreateProjectDto, userId: string): Promise<Project> {
    const project = await this.projectRepo.save(
      this.projectRepo.create({
        userId,
        name: dto.name,
        description: dto.description ?? null,
        avatarUrl: dto.avatarUrl ?? null,
      }),
    );

    await this.memberRepo.save(
      this.memberRepo.create({
        projectId: project.id,
        userId,
        role: 'owner',
      }),
    );

    return project;
  }

  async update(
    id: string,
    dto: UpdateProjectDto,
    userId: string,
  ): Promise<Project> {
    const project = await this.findOneAsOwner(id, userId);
    Object.assign(project, dto);
    return this.projectRepo.save(project);
  }

  async remove(id: string, userId: string): Promise<void> {
    const project = await this.findOneAsOwner(id, userId);
    // Read before the delete — the boards cascade away with the project.
    let boardIds: string[] = [];
    try {
      boardIds = await this.boardClone.boardIdsForProject(id);
    } catch (error) {
      this.logger.warn(
        `Could not list boards of project ${id} for workspace cleanup: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    await this.projectRepo.remove(project);
    // Logs its own failures; never throws.
    await this.boardClone.removeBoardWorkspaces(boardIds);
  }

  async getRepositories(
    projectId: string,
    userId: string,
  ): Promise<ProjectRepository[]> {
    await this.findOne(projectId, userId);
    return this.projectRepoLinkRepo.find({
      where: { projectId },
      relations: { repository: { gitAccount: true }, project: true },
      order: { role: 'ASC' },
    });
  }

  async setRepositories(
    projectId: string,
    dto: SetProjectRepositoriesDto,
    userId: string,
  ): Promise<ProjectRepository[]> {
    const project = await this.findOneAsOwner(projectId, userId);

    const expectedRoles =
      dto.mode === 'single' ? ['single'] : ['frontend', 'backend'];
    const providedRoles = dto.repositories.map((item) => item.role).sort();
    const sortedExpected = [...expectedRoles].sort();

    if (
      providedRoles.length !== sortedExpected.length ||
      providedRoles.some((role, index) => role !== sortedExpected[index])
    ) {
      throw new BadRequestException(
        dto.mode === 'single'
          ? 'A single-repository project requires exactly one "single" repository.'
          : 'A dual-repository project requires one "frontend" and one "backend" repository.',
      );
    }

    const repositoryIds = dto.repositories.map((item) => item.repositoryId);
    const repositories = await this.repositoryRepo.find({
      where: { id: In(repositoryIds) },
      relations: { gitAccount: true },
    });

    for (const item of dto.repositories) {
      const repo = repositories.find((r) => r.id === item.repositoryId);
      if (!repo || repo.gitAccount.userId !== userId) {
        throw new BadRequestException(
          'One or more repositories are invalid or not accessible.',
        );
      }
    }

    await this.projectRepoLinkRepo.delete({ projectId });

    const links = dto.repositories.map((item) =>
      this.projectRepoLinkRepo.create({
        projectId,
        repositoryId: item.repositoryId,
        role: item.role,
      }),
    );
    await this.projectRepoLinkRepo.save(links);

    project.repositoryMode = dto.mode;
    await this.projectRepo.save(project);

    return this.getRepositories(projectId, userId);
  }

  async clearRepositories(projectId: string, userId: string): Promise<void> {
    const project = await this.findOneAsOwner(projectId, userId);
    await this.projectRepoLinkRepo.delete({ projectId });
    project.repositoryMode = null;
    await this.projectRepo.save(project);
  }
}
