import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { Project } from '../entities/project.entity';
import { ProjectRepository } from '../entities/project-repository.entity';
import { Repository as RepoEntity } from '../entities/repository.entity';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { SetProjectRepositoriesDto } from './dto/set-project-repositories.dto';

@Injectable()
export class ProjectsService {
  constructor(
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(ProjectRepository)
    private readonly projectRepoLinkRepo: Repository<ProjectRepository>,
    @InjectRepository(RepoEntity)
    private readonly repositoryRepo: Repository<RepoEntity>,
  ) {}

  async findAllByUser(userId: string): Promise<Project[]> {
    return this.projectRepo.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(id: string, userId: string): Promise<Project> {
    const project = await this.projectRepo.findOne({ where: { id, userId } });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return project;
  }

  async create(dto: CreateProjectDto, userId: string): Promise<Project> {
    const project = this.projectRepo.create({
      userId,
      name: dto.name,
      description: dto.description ?? null,
      avatarUrl: dto.avatarUrl ?? null,
    });
    return this.projectRepo.save(project);
  }

  async update(
    id: string,
    dto: UpdateProjectDto,
    userId: string,
  ): Promise<Project> {
    const project = await this.findOne(id, userId);
    Object.assign(project, dto);
    return this.projectRepo.save(project);
  }

  async remove(id: string, userId: string): Promise<void> {
    const project = await this.findOne(id, userId);
    await this.projectRepo.remove(project);
  }

  async getRepositories(
    projectId: string,
    userId: string,
  ): Promise<ProjectRepository[]> {
    await this.findOne(projectId, userId);
    return this.projectRepoLinkRepo.find({
      where: { projectId },
      relations: { repository: { githubAccount: true }, project: true },
      order: { role: 'ASC' },
    });
  }

  async setRepositories(
    projectId: string,
    dto: SetProjectRepositoriesDto,
    userId: string,
  ): Promise<ProjectRepository[]> {
    const project = await this.findOne(projectId, userId);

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
      relations: { githubAccount: true },
    });

    for (const item of dto.repositories) {
      const repo = repositories.find((r) => r.id === item.repositoryId);
      if (!repo || repo.githubAccount.userId !== userId) {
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
    const project = await this.findOne(projectId, userId);
    await this.projectRepoLinkRepo.delete({ projectId });
    project.repositoryMode = null;
    await this.projectRepo.save(project);
  }
}
