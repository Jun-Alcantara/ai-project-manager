import { GitHubAccount } from './github-account.entity';
export declare class User {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    passwordHash: string;
    createdAt: Date;
    githubAccounts: GitHubAccount[];
}
