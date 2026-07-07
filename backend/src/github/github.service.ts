import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Octokit } from 'octokit';
import * as crypto from 'crypto';
import { GitHubAccount } from '../entities/github-account.entity';
import { Repository as RepoEntity } from '../entities/repository.entity';

const ALGORITHM = 'aes-256-gcm';

@Injectable()
export class GitHubService {
  constructor(
    private readonly configService: ConfigService,
    @InjectRepository(GitHubAccount)
    private readonly githubAccountRepo: Repository<GitHubAccount>,
    @InjectRepository(RepoEntity)
    private readonly repositoryRepo: Repository<RepoEntity>,
  ) {}

  getAuthorizationUrl(): string {
    const clientId = this.configService.get<string>('GITHUB_CLIENT_ID');
    const callbackUrl = this.configService.get<string>(
      'GITHUB_CALLBACK_URL',
      'http://localhost:3001/api/auth/github/callback',
    );

    const params = new URLSearchParams({
      client_id: clientId!,
      redirect_uri: callbackUrl,
      scope: 'repo,read:user',
    });

    return `https://github.com/login/oauth/authorize?${params.toString()}`;
  }

  async handleCallback(code: string, userId: string) {
    const accessToken = await this.exchangeCodeForToken(code);
    return this.linkAccount(accessToken, userId, 'bearer', 'repo,read:user');
  }

  async connectWithToken(token: string, userId: string) {
    const trimmed = token?.trim();
    if (!trimmed) {
      throw new BadRequestException('A personal access token is required');
    }

    let scope = 'personal_access_token';
    const octokit = new Octokit({ auth: trimmed });
    try {
      const response = await octokit.rest.users.getAuthenticated();
      const scopeHeader = response.headers['x-oauth-scopes'];
      if (typeof scopeHeader === 'string' && scopeHeader.length > 0) {
        scope = scopeHeader.replace(/\s+/g, '');
      }
    } catch {
      throw new BadRequestException(
        'Invalid personal access token. Check the token and its permissions.',
      );
    }

    return this.linkAccount(trimmed, userId, 'pat', scope);
  }

  private async linkAccount(
    accessToken: string,
    userId: string,
    tokenType: string,
    scope: string,
  ) {
    const octokit = new Octokit({ auth: accessToken });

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
    } else {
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

  async getAccounts(userId: string): Promise<GitHubAccount[]> {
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
      .getRawMany<{ accountId: string; count: string }>();

    const countByAccount = new Map(
      counts.map((row) => [row.accountId, Number(row.count)]),
    );

    return accounts.map((account) => {
      account.repositoryCount = countByAccount.get(account.id) ?? 0;
      return account;
    });
  }

  async disconnectAccount(accountId: string, userId: string): Promise<void> {
    const account = await this.githubAccountRepo.findOne({
      where: { id: accountId },
    });
    if (!account) {
      throw new NotFoundException('GitHub account not found');
    }
    if (account.userId !== userId) {
      throw new ForbiddenException();
    }
    await this.githubAccountRepo.remove(account);
  }

  async syncRepositories(accountId: string): Promise<RepoEntity[]> {
    const account = await this.githubAccountRepo.findOne({
      where: { id: accountId },
    });
    if (!account) {
      throw new NotFoundException('GitHub account not found');
    }

    const accessToken = this.decryptToken(account.accessTokenEncrypted);
    const octokit = new Octokit({ auth: accessToken });

    const repos: Awaited<
      ReturnType<typeof octokit.rest.repos.listForAuthenticatedUser>
    >['data'] = [];
    let page = 1;

    while (true) {
      const { data } = await octokit.rest.repos.listForAuthenticatedUser({
        per_page: 100,
        page,
        sort: 'updated',
        affiliation: 'owner,collaborator,organization_member',
      });

      if (data.length === 0) break;
      repos.push(...data);
      page++;
    }

    for (const repo of repos) {
      await this.repositoryRepo.upsert(
        {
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
        },
        ['githubAccountId', 'githubRepoId'],
      );
    }

    return this.getRepositories(accountId);
  }

  async getRepositories(accountId: string): Promise<RepoEntity[]> {
    return this.repositoryRepo.find({
      where: { githubAccountId: accountId },
      order: { starsCount: 'DESC' },
    });
  }

  async getAccountById(accountId: string): Promise<GitHubAccount | null> {
    return this.githubAccountRepo.findOne({ where: { id: accountId } });
  }

  private async exchangeCodeForToken(code: string): Promise<string> {
    const clientId = this.configService.get<string>('GITHUB_CLIENT_ID');
    const clientSecret = this.configService.get<string>('GITHUB_CLIENT_SECRET');

    const response = await fetch(
      'https://github.com/login/oauth/access_token',
      {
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
      },
    );

    const data = (await response.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };

    if (data.error || !data.access_token) {
      throw new BadRequestException(
        data.error_description ?? 'Failed to exchange code for token',
      );
    }

    return data.access_token;
  }

  private encryptToken(token: string): string {
    const key = Buffer.from(
      this.configService.get<string>(
        'ENCRYPTION_KEY',
        'default-key-32chars!!!',
      ),
      'utf8',
    );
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

  decryptToken(encrypted: string): string {
    const key = Buffer.from(
      this.configService.get<string>(
        'ENCRYPTION_KEY',
        'default-key-32chars!!!',
      ),
      'utf8',
    );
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
}
