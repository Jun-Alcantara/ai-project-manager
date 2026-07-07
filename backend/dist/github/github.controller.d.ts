import type { Response, Request } from 'express';
import { GitHubService } from './github.service';
import { ConfigService } from '@nestjs/config';
interface AuthenticatedRequest extends Request {
    user: {
        id: string;
        email: string;
    };
}
export declare class GitHubController {
    private readonly githubService;
    private readonly configService;
    constructor(githubService: GitHubService, configService: ConfigService);
    redirectToGitHub(res: Response): void;
    handleCallback(code: string, req: AuthenticatedRequest, res: Response): Promise<void>;
    getAccounts(req: AuthenticatedRequest): Promise<import("../entities").GitHubAccount[]>;
    connectWithToken(token: string, req: AuthenticatedRequest): Promise<import("../entities").GitHubAccount>;
    disconnectAccount(id: string, req: AuthenticatedRequest): Promise<void>;
    getRepositories(id: string): Promise<import("../entities").Repository[]>;
    syncRepositories(id: string): Promise<import("../entities").Repository[]>;
}
export {};
