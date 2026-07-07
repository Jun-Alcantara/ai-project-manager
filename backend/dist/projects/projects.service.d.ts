import { Repository } from 'typeorm';
import { Project } from '../entities/project.entity';
import { ProjectRepository } from '../entities/project-repository.entity';
import { Repository as RepoEntity } from '../entities/repository.entity';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { SetProjectRepositoriesDto } from './dto/set-project-repositories.dto';
export declare class ProjectsService {
    private readonly projectRepo;
    private readonly projectRepoLinkRepo;
    private readonly repositoryRepo;
    constructor(projectRepo: Repository<Project>, projectRepoLinkRepo: Repository<ProjectRepository>, repositoryRepo: Repository<RepoEntity>);
    findAllByUser(userId: string): Promise<Project[]>;
    findOne(id: string, userId: string): Promise<Project>;
    create(dto: CreateProjectDto, userId: string): Promise<Project>;
    update(id: string, dto: UpdateProjectDto, userId: string): Promise<Project>;
    remove(id: string, userId: string): Promise<void>;
    getRepositories(projectId: string, userId: string): Promise<ProjectRepository[]>;
    setRepositories(projectId: string, dto: SetProjectRepositoriesDto, userId: string): Promise<ProjectRepository[]>;
    clearRepositories(projectId: string, userId: string): Promise<void>;
}
