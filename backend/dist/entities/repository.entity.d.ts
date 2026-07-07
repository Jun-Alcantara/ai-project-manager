import { GitHubAccount } from './github-account.entity';
export declare class Repository {
    id: string;
    githubAccountId: string;
    githubAccount: GitHubAccount;
    githubRepoId: number;
    name: string;
    fullName: string;
    description: string;
    private: boolean;
    htmlUrl: string;
    cloneUrl: string;
    language: string;
    starsCount: number;
    defaultBranch: string;
    createdAt: Date;
    updatedAt: Date;
}
