import { Project } from './project.entity';
import { Repository } from './repository.entity';
export type ProjectRepositoryRole = 'single' | 'frontend' | 'backend';
export declare class ProjectRepository {
    id: string;
    projectId: string;
    project: Project;
    repositoryId: string;
    repository: Repository;
    role: ProjectRepositoryRole;
    createdAt: Date;
}
