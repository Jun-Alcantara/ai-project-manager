import { User } from './user.entity';
import { Repository } from './repository.entity';
export declare class GitHubAccount {
    id: string;
    userId: string;
    user: User;
    githubUserId: number;
    username: string;
    avatarUrl: string;
    accessTokenEncrypted: string;
    tokenType: string;
    scope: string;
    createdAt: Date;
    repositories: Repository[];
    repositoryCount?: number;
}
