import { Injectable } from '@nestjs/common';
import { Octokit } from 'octokit';
import { GitProviderKey } from '../../entities/git-account.entity';
import {
  GitAccountProfile,
  GitCredentials,
  GitProvider,
  GitRemoteRepository,
} from './git-provider.interface';

@Injectable()
export class GitHubProvider implements GitProvider {
  readonly key: GitProviderKey = 'github';
  readonly label = 'GitHub';

  async getProfile(credentials: GitCredentials): Promise<GitAccountProfile> {
    const octokit = new Octokit({ auth: credentials.accessToken });
    const { data } = await octokit.rest.users.getAuthenticated();

    return {
      providerAccountId: String(data.id),
      username: data.login,
      avatarUrl: data.avatar_url,
    };
  }

  /** The scopes a personal access token was issued with, if it reports them. */
  async getTokenScopes(accessToken: string): Promise<string | null> {
    const octokit = new Octokit({ auth: accessToken });
    const response = await octokit.rest.users.getAuthenticated();
    const scopeHeader = response.headers['x-oauth-scopes'];

    if (typeof scopeHeader === 'string' && scopeHeader.length > 0) {
      return scopeHeader.replace(/\s+/g, '');
    }
    return null;
  }

  async listRepositories(
    credentials: GitCredentials,
  ): Promise<GitRemoteRepository[]> {
    const octokit = new Octokit({ auth: credentials.accessToken });
    const repos: GitRemoteRepository[] = [];
    let page = 1;

    while (true) {
      const { data } = await octokit.rest.repos.listForAuthenticatedUser({
        per_page: 100,
        page,
        sort: 'updated',
        affiliation: 'owner,collaborator,organization_member',
      });

      if (data.length === 0) break;

      repos.push(
        ...data.map((repo) => ({
          providerRepoId: String(repo.id),
          name: repo.name,
          fullName: repo.full_name,
          description: repo.description ?? undefined,
          private: repo.private,
          htmlUrl: repo.html_url,
          cloneUrl: repo.clone_url,
          language: repo.language ?? undefined,
          starsCount: repo.stargazers_count ?? 0,
          defaultBranch: repo.default_branch,
        })),
      );
      page++;
    }

    return repos;
  }

  buildAuthenticatedCloneUrl(
    cloneUrl: string,
    credentials: GitCredentials,
  ): string {
    const url = new URL(cloneUrl);
    return `https://${credentials.accessToken}@${url.host}${url.pathname}`;
  }
}
