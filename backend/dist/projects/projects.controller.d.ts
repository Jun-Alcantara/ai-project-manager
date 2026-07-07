import type { Request } from 'express';
import { ProjectsService } from './projects.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { SetProjectRepositoriesDto } from './dto/set-project-repositories.dto';
interface AuthenticatedRequest extends Request {
    user: {
        id: string;
        email: string;
    };
}
export declare class ProjectsController {
    private readonly projectsService;
    constructor(projectsService: ProjectsService);
    findAll(req: AuthenticatedRequest): Promise<import("../entities").Project[]>;
    findOne(id: string, req: AuthenticatedRequest): Promise<import("../entities").Project>;
    create(dto: CreateProjectDto, req: AuthenticatedRequest): Promise<import("../entities").Project>;
    update(id: string, dto: UpdateProjectDto, req: AuthenticatedRequest): Promise<import("../entities").Project>;
    remove(id: string, req: AuthenticatedRequest): Promise<void>;
    getRepositories(id: string, req: AuthenticatedRequest): Promise<import("../entities").ProjectRepository[]>;
    setRepositories(id: string, dto: SetProjectRepositoriesDto, req: AuthenticatedRequest): Promise<import("../entities").ProjectRepository[]>;
    clearRepositories(id: string, req: AuthenticatedRequest): Promise<void>;
}
export {};
