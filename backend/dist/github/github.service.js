"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.GitHubService = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const octokit_1 = require("octokit");
const crypto = __importStar(require("crypto"));
const github_account_entity_1 = require("../entities/github-account.entity");
const repository_entity_1 = require("../entities/repository.entity");
const ALGORITHM = 'aes-256-gcm';
let GitHubService = class GitHubService {
    configService;
    githubAccountRepo;
    repositoryRepo;
    constructor(configService, githubAccountRepo, repositoryRepo) {
        this.configService = configService;
        this.githubAccountRepo = githubAccountRepo;
        this.repositoryRepo = repositoryRepo;
    }
    getAuthorizationUrl() {
        const clientId = this.configService.get('GITHUB_CLIENT_ID');
        const callbackUrl = this.configService.get('GITHUB_CALLBACK_URL', 'http://localhost:3001/api/auth/github/callback');
        const params = new URLSearchParams({
            client_id: clientId,
            redirect_uri: callbackUrl,
            scope: 'repo,read:user',
        });
        return `https://github.com/login/oauth/authorize?${params.toString()}`;
    }
    async handleCallback(code, userId) {
        const accessToken = await this.exchangeCodeForToken(code);
        return this.linkAccount(accessToken, userId, 'bearer', 'repo,read:user');
    }
    async connectWithToken(token, userId) {
        const trimmed = token?.trim();
        if (!trimmed) {
            throw new common_1.BadRequestException('A personal access token is required');
        }
        let scope = 'personal_access_token';
        const octokit = new octokit_1.Octokit({ auth: trimmed });
        try {
            const response = await octokit.rest.users.getAuthenticated();
            const scopeHeader = response.headers['x-oauth-scopes'];
            if (typeof scopeHeader === 'string' && scopeHeader.length > 0) {
                scope = scopeHeader.replace(/\s+/g, '');
            }
        }
        catch {
            throw new common_1.BadRequestException('Invalid personal access token. Check the token and its permissions.');
        }
        return this.linkAccount(trimmed, userId, 'pat', scope);
    }
    async linkAccount(accessToken, userId, tokenType, scope) {
        const octokit = new octokit_1.Octokit({ auth: accessToken });
        const { data: githubUser } = await octokit.rest.users.getAuthenticated();
        const encrypted = this.encryptToken(accessToken);
        let account = await this.githubAccountRepo.findOne({
            where: { userId, githubUserId: githubUser.id },
        });
        if (account) {
            account.accessTokenEncrypted = encrypted;
            account.username = githubUser.login;
            account.avatarUrl = githubUser.avatar_url;
            account.tokenType = tokenType;
            account.scope = scope;
            await this.githubAccountRepo.save(account);
        }
        else {
            account = this.githubAccountRepo.create({
                userId,
                githubUserId: githubUser.id,
                username: githubUser.login,
                avatarUrl: githubUser.avatar_url,
                accessTokenEncrypted: encrypted,
                tokenType,
                scope,
            });
            await this.githubAccountRepo.save(account);
        }
        await this.syncRepositories(account.id);
        return account;
    }
    async getAccounts(userId) {
        const accounts = await this.githubAccountRepo.find({
            where: { userId },
            order: { createdAt: 'DESC' },
        });
        if (accounts.length === 0) {
            return accounts;
        }
        const counts = await this.repositoryRepo
            .createQueryBuilder('repo')
            .select('repo.githubAccountId', 'accountId')
            .addSelect('COUNT(*)', 'count')
            .where('repo.githubAccountId IN (:...ids)', {
            ids: accounts.map((account) => account.id),
        })
            .groupBy('repo.githubAccountId')
            .getRawMany();
        const countByAccount = new Map(counts.map((row) => [row.accountId, Number(row.count)]));
        return accounts.map((account) => {
            account.repositoryCount = countByAccount.get(account.id) ?? 0;
            return account;
        });
    }
    async disconnectAccount(accountId, userId) {
        const account = await this.githubAccountRepo.findOne({
            where: { id: accountId },
        });
        if (!account) {
            throw new common_1.NotFoundException('GitHub account not found');
        }
        if (account.userId !== userId) {
            throw new common_1.ForbiddenException();
        }
        await this.githubAccountRepo.remove(account);
    }
    async syncRepositories(accountId) {
        const account = await this.githubAccountRepo.findOne({
            where: { id: accountId },
        });
        if (!account) {
            throw new common_1.NotFoundException('GitHub account not found');
        }
        const accessToken = this.decryptToken(account.accessTokenEncrypted);
        const octokit = new octokit_1.Octokit({ auth: accessToken });
        const repos = [];
        let page = 1;
        while (true) {
            const { data } = await octokit.rest.repos.listForAuthenticatedUser({
                per_page: 100,
                page,
                sort: 'updated',
                affiliation: 'owner,collaborator,organization_member',
            });
            if (data.length === 0)
                break;
            repos.push(...data);
            page++;
        }
        for (const repo of repos) {
            await this.repositoryRepo.upsert({
                githubAccountId: accountId,
                githubRepoId: repo.id,
                name: repo.name,
                fullName: repo.full_name,
                description: repo.description ?? undefined,
                private: repo.private,
                htmlUrl: repo.html_url,
                cloneUrl: repo.clone_url,
                language: repo.language ?? undefined,
                starsCount: repo.stargazers_count ?? 0,
                defaultBranch: repo.default_branch,
            }, ['githubAccountId', 'githubRepoId']);
        }
        return this.getRepositories(accountId);
    }
    async getRepositories(accountId) {
        return this.repositoryRepo.find({
            where: { githubAccountId: accountId },
            order: { starsCount: 'DESC' },
        });
    }
    async getAccountById(accountId) {
        return this.githubAccountRepo.findOne({ where: { id: accountId } });
    }
    async exchangeCodeForToken(code) {
        const clientId = this.configService.get('GITHUB_CLIENT_ID');
        const clientSecret = this.configService.get('GITHUB_CLIENT_SECRET');
        const response = await fetch('https://github.com/login/oauth/access_token', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
            },
            body: JSON.stringify({
                client_id: clientId,
                client_secret: clientSecret,
                code,
            }),
        });
        const data = (await response.json());
        if (data.error || !data.access_token) {
            throw new common_1.BadRequestException(data.error_description ?? 'Failed to exchange code for token');
        }
        return data.access_token;
    }
    encryptToken(token) {
        const key = Buffer.from(this.configService.get('ENCRYPTION_KEY', 'default-key-32chars!!!'), 'utf8');
        const iv = crypto.randomBytes(16);
        const cipher = crypto.createCipheriv(ALGORITHM, key.slice(0, 32), iv);
        const encrypted = Buffer.concat([
            cipher.update(token, 'utf8'),
            cipher.final(),
        ]);
        const authTag = cipher.getAuthTag();
        const result = Buffer.concat([iv, authTag, encrypted]);
        return result.toString('base64');
    }
    decryptToken(encrypted) {
        const key = Buffer.from(this.configService.get('ENCRYPTION_KEY', 'default-key-32chars!!!'), 'utf8');
        const data = Buffer.from(encrypted, 'base64');
        const iv = data.subarray(0, 16);
        const authTag = data.subarray(16, 32);
        const ciphertext = data.subarray(32);
        const decipher = crypto.createDecipheriv(ALGORITHM, key.slice(0, 32), iv);
        decipher.setAuthTag(authTag);
        return Buffer.concat([
            decipher.update(ciphertext),
            decipher.final(),
        ]).toString('utf8');
    }
};
exports.GitHubService = GitHubService;
exports.GitHubService = GitHubService = __decorate([
    (0, common_1.Injectable)(),
    __param(1, (0, typeorm_1.InjectRepository)(github_account_entity_1.GitHubAccount)),
    __param(2, (0, typeorm_1.InjectRepository)(repository_entity_1.Repository)),
    __metadata("design:paramtypes", [config_1.ConfigService,
        typeorm_2.Repository,
        typeorm_2.Repository])
], GitHubService);
//# sourceMappingURL=github.service.js.map