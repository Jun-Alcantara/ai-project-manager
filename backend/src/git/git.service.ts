import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as crypto from 'crypto';
import { GitAccount, GitProviderKey } from '../entities/git-account.entity';
import { Repository as RepoEntity } from '../entities/repository.entity';
import { normalizeGitRemote } from '../ai/mcp/workspace-links.service';
import { GitHubProvider } from './providers/github.provider';
import {
  BitbucketProvider,
  REQUIRED_SCOPES,
} from './providers/bitbucket.provider';
import {
  GitCredentials,
  GitProvider,
} from './providers/git-provider.interface';

const ALGORITHM = 'aes-256-gcm';

/**
 * Drops any `user:password@` from an HTTPS URL. Credentials belong in the
 * request that needs them, never in something persisted like `.git/config`.
 */
export function stripCredentials(cloneUrl: string): string {
  try {
    const url = new URL(cloneUrl);
    url.username = '';
    url.password = '';
    return url.toString();
  } catch {
    return cloneUrl;
  }
}

@Injectable()
export class GitService {
  private readonly providers: Record<GitProviderKey, GitProvider>;

  constructor(
    private readonly configService: ConfigService,
    private readonly githubProvider: GitHubProvider,
    private readonly bitbucketProvider: BitbucketProvider,
    @InjectRepository(GitAccount)
    private readonly gitAccountRepo: Repository<GitAccount>,
    @InjectRepository(RepoEntity)
    private readonly repositoryRepo: Repository<RepoEntity>,
  ) {
    this.providers = {
      github: githubProvider,
      bitbucket: bitbucketProvider,
    };
  }

  getProvider(key: GitProviderKey): GitProvider {
    const provider = this.providers[key];
    if (!provider) {
      throw new BadRequestException(`Unknown git provider: ${key}`);
    }
    return provider;
  }

  // ---------------------------------------------------------------- GitHub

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
    return this.linkAccount({
      userId,
      provider: 'github',
      credentials: { accessToken, login: '', tokenType: 'bearer' },
      scope: 'repo,read:user',
    });
  }

  async connectWithToken(token: string, userId: string) {
    const trimmed = token?.trim();
    if (!trimmed) {
      throw new BadRequestException('A personal access token is required');
    }

    let scope = 'personal_access_token';
    try {
      scope = (await this.githubProvider.getTokenScopes(trimmed)) ?? scope;
    } catch {
      throw new BadRequestException(
        'Invalid personal access token. Check the token and its permissions.',
      );
    }

    return this.linkAccount({
      userId,
      provider: 'github',
      credentials: { accessToken: trimmed, login: '', tokenType: 'pat' },
      scope,
    });
  }

  // ------------------------------------------------------------- Bitbucket

  /**
   * Bitbucket API tokens authenticate over Basic auth as
   * `<atlassian account email>:<token>`, so the email is half the credential
   * rather than something we can look up afterwards. App passwords, the old
   * mechanism, were disabled by Atlassian on 9 June 2026.
   */
  async connectBitbucketApiToken(
    email: string,
    apiToken: string,
    userId: string,
  ) {
    const trimmedEmail = email?.trim();
    const trimmedToken = apiToken?.trim();

    if (!trimmedEmail || !trimmedToken) {
      throw new BadRequestException(
        'An Atlassian account email and API token are both required',
      );
    }

    return this.linkAccount({
      userId,
      provider: 'bitbucket',
      credentials: {
        accessToken: trimmedToken,
        login: trimmedEmail,
        tokenType: 'api_token',
      },
      scope: REQUIRED_SCOPES.join(','),
    });
  }

  // ------------------------------------------------------------- Accounts

  private async linkAccount(input: {
    userId: string;
    provider: GitProviderKey;
    credentials: GitCredentials;
    scope: string;
  }): Promise<GitAccount> {
    const provider = this.getProvider(input.provider);
    const profile = await provider.getProfile(input.credentials);

    const encrypted = this.encryptToken(input.credentials.accessToken);

    let account = await this.gitAccountRepo.findOne({
      where: {
        userId: input.userId,
        provider: input.provider,
        providerAccountId: profile.providerAccountId,
      },
    });

    if (account) {
      account.accessTokenEncrypted = encrypted;
      account.username = profile.username;
      account.credentialLogin = input.credentials.login || null;
      account.avatarUrl = profile.avatarUrl!;
      account.tokenType = input.credentials.tokenType;
      account.scope = input.scope;
    } else {
      account = this.gitAccountRepo.create({
        userId: input.userId,
        provider: input.provider,
        providerAccountId: profile.providerAccountId,
        username: profile.username,
        credentialLogin: input.credentials.login || null,
        avatarUrl: profile.avatarUrl,
        accessTokenEncrypted: encrypted,
        tokenType: input.credentials.tokenType,
        scope: input.scope,
      });
    }

    await this.gitAccountRepo.save(account);
    await this.syncRepositories(account.id);

    return account;
  }

  async getAccounts(userId: string): Promise<GitAccount[]> {
    const accounts = await this.gitAccountRepo.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });

    if (accounts.length === 0) {
      return accounts;
    }

    const counts = await this.repositoryRepo
      .createQueryBuilder('repo')
      .select('repo.gitAccountId', 'accountId')
      .addSelect('COUNT(*)', 'count')
      .where('repo.gitAccountId IN (:...ids)', {
        ids: accounts.map((account) => account.id),
      })
      .groupBy('repo.gitAccountId')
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
    const account = await this.gitAccountRepo.findOne({
      where: { id: accountId },
    });
    if (!account) {
      throw new NotFoundException('Git account not found');
    }
    if (account.userId !== userId) {
      throw new ForbiddenException();
    }
    await this.gitAccountRepo.remove(account);
  }

  // --------------------------------------------------------- Repositories

  async syncRepositories(accountId: string): Promise<RepoEntity[]> {
    const account = await this.gitAccountRepo.findOne({
      where: { id: accountId },
    });
    if (!account) {
      throw new NotFoundException('Git account not found');
    }

    const provider = this.getProvider(account.provider);
    const repos = await provider.listRepositories(this.credentialsFor(account));

    for (const repo of repos) {
      await this.repositoryRepo.upsert(
        {
          gitAccountId: accountId,
          providerRepoId: repo.providerRepoId,
          name: repo.name,
          fullName: repo.fullName,
          description: repo.description,
          private: repo.private,
          htmlUrl: repo.htmlUrl,
          cloneUrl: repo.cloneUrl,
          language: repo.language,
          starsCount: repo.starsCount,
          defaultBranch: repo.defaultBranch,
        },
        ['gitAccountId', 'providerRepoId'],
      );
    }

    return this.getRepositories(accountId);
  }

  async getRepositories(accountId: string): Promise<RepoEntity[]> {
    return this.repositoryRepo.find({
      where: { gitAccountId: accountId },
      order: { starsCount: 'DESC', fullName: 'ASC' },
    });
  }

  async getAccountById(accountId: string): Promise<GitAccount | null> {
    return this.gitAccountRepo.findOne({ where: { id: accountId } });
  }

  // --------------------------------------------------------- Credentials

  /** The decrypted credential for an account, ready to hand to its provider. */
  credentialsFor(account: GitAccount): GitCredentials {
    return {
      accessToken: this.decryptToken(account.accessTokenEncrypted),
      login: account.credentialLogin ?? account.username,
      tokenType: account.tokenType,
    };
  }

  /** An HTTPS clone URL with the account's credential embedded. */
  buildAuthenticatedCloneUrl(account: GitAccount, cloneUrl: string): string {
    return this.getProvider(account.provider).buildAuthenticatedCloneUrl(
      cloneUrl,
      this.credentialsFor(account),
    );
  }

  /**
   * An authenticated URL for whichever stored repository matches `remoteUrl`,
   * or null when none does. Lets a checked-out workspace fetch without keeping
   * a credential in its `.git/config`.
   *
   * The same remote can be stored once per git account that synced it, and
   * those accounts' credentials are not interchangeable. Pass
   * `preferRepositoryIds` — the repository rows actually linked to the
   * workspace — and a match among them wins, so the fetch uses the credential
   * of the account that owns the linked row rather than whichever user's copy
   * happens to come first.
   */
  async authenticatedUrlForRemote(
    remoteUrl: string,
    preferRepositoryIds?: readonly string[],
  ): Promise<string | null> {
    const wanted = normalizeGitRemote(remoteUrl);
    if (!wanted) return null;

    const candidates = await this.repositoryRepo.find({
      relations: { gitAccount: true },
    });

    const matches = candidates.filter(
      (repo) =>
        repo.cloneUrl &&
        repo.gitAccount &&
        normalizeGitRemote(repo.cloneUrl) === wanted,
    );
    const preferred = preferRepositoryIds?.length
      ? matches.find((repo) => preferRepositoryIds.includes(repo.id))
      : undefined;
    const match = preferred ?? matches[0];
    if (!match?.cloneUrl || !match.gitAccount) return null;

    return this.buildAuthenticatedCloneUrl(match.gitAccount, match.cloneUrl);
  }

  /**
   * An authenticated clone URL for one stored repository row, using the
   * credential of the git account that owns that row. Null when the row is
   * gone, has no clone URL, or has lost its account.
   */
  async authenticatedUrlForRepository(
    repositoryId: string,
  ): Promise<string | null> {
    const repo = await this.repositoryRepo.findOne({
      where: { id: repositoryId },
      relations: { gitAccount: true },
    });
    if (!repo?.cloneUrl || !repo.gitAccount) return null;
    return this.buildAuthenticatedCloneUrl(repo.gitAccount, repo.cloneUrl);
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
