import { Repository } from 'typeorm';
import { Repository as RepoEntity } from '../entities/repository.entity';
export declare class RepositoriesService {
    private readonly repositoryRepo;
    constructor(repositoryRepo: Repository<RepoEntity>);
    findAllByUser(userId: string): Promise<RepoEntity[]>;
}
