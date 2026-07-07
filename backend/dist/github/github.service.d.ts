import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { GitHubAccount } from '../entities/github-account.entity';
import { Repository as RepoEntity } from '../entities/repository.entity';
export declare class GitHubService {
    private readonly configService;
    private readonly githubAccountRepo;
    private readonly repositoryRepo;
    constructor(configService: ConfigService, githubAccountRepo: Repository<GitHubAccount>, repositoryRepo: Repository<RepoEntity>);
    getAuthorizationUrl(): string;
    handleCallback(code: string, userId: string): Promise<GitHubAccount>;
    connectWithToken(token: string, userId: string): Promise<GitHubAccount>;
    private linkAccount;
    getAccounts(userId: string): Promise<GitHubAccount[]>;
    disconnectAccount(accountId: string, userId: string): Promise<void>;
    syncRepositories(accountId: string): Promise<RepoEntity[]>;
    getRepositories(accountId: string): Promise<RepoEntity[]>;
    getAccountById(accountId: string): Promise<GitHubAccount | null>;
    private exchangeCodeForToken;
    private encryptToken;
    decryptToken(encrypted: string): string;
}
