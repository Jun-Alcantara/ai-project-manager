import { BadRequestException, Injectable } from '@nestjs/common';
import { GitProviderKey } from '../../entities/git-account.entity';
import {
  GitAccountProfile,
  GitCredentials,
  GitProvider,
  GitRemoteRepository,
} from './git-provider.interface';

const API_BASE = 'https://api.bitbucket.org/2.0';

/**
 * Endpoints that list the workspaces a user belongs to, newest first. Atlassian
 * retired the cross-workspace APIs in waves under CHANGE-2770 and replaced them
 * more than once, so rather than bet on a single path we walk the known ones
 * and use the first that is still alive. A retired endpoint answers 410.
 */
const WORKSPACE_ENDPOINTS = [
  `${API_BASE}/user/workspaces?pagelen=100`,
  `${API_BASE}/user/permissions/workspaces?pagelen=100`,
  `${API_BASE}/workspaces?role=member&pagelen=100`,
];

/**
 * `/2.0/user` is gated on read:user:bitbucket rather than read:account, which
 * is easy to miss when ticking scopes — a token without it fails the very first
 * call of the connect flow. read:workspace:bitbucket covers the workspace
 * enumeration that repository listing now depends on.
 */
export const REQUIRED_SCOPES = [
  'read:account',
  'read:user:bitbucket',
  'read:workspace:bitbucket',
  'read:repository:bitbucket',
];

interface BitbucketUser {
  uuid: string;
  username?: string;
  nickname?: string;
  display_name?: string;
  links?: { avatar?: { href?: string } };
}

interface BitbucketRepository {
  uuid: string;
  name: string;
  full_name: string;
  description?: string;
  is_private: boolean;
  language?: string;
  mainbranch?: { name?: string };
  links?: {
    html?: { href?: string };
    clone?: { name: string; href: string }[];
  };
}

/**
 * The workspace endpoints disagree on shape: some return the workspace itself,
 * others a membership object wrapping it.
 */
interface BitbucketWorkspaceItem {
  uuid?: string;
  slug?: string;
  name?: string;
  workspace?: { uuid?: string; slug?: string; name?: string };
}

interface BitbucketPage<T> {
  values?: T[];
  next?: string;
}

/** A 410 from Bitbucket: the endpoint itself is gone, not the credential. */
class GoneError extends BadRequestException {}

@Injectable()
export class BitbucketProvider implements GitProvider {
  readonly key: GitProviderKey = 'bitbucket';
  readonly label = 'Bitbucket';

  async getProfile(credentials: GitCredentials): Promise<GitAccountProfile> {
    const user = await this.request<BitbucketUser>(
      `${API_BASE}/user`,
      credentials,
    );

    return {
      providerAccountId: user.uuid,
      // Bitbucket omits `username` from this endpoint for some accounts, so
      // fall back through the other display fields before the raw uuid.
      username:
        user.username ||
        user.nickname ||
        user.display_name ||
        credentials.login,
      avatarUrl: user.links?.avatar?.href,
    };
  }

  /**
   * Bitbucket removed the cross-workspace `GET /2.0/repositories?role=member`
   * on 14 April 2026 (CHANGE-2770), so the only way to see everything a user
   * can reach is to enumerate their workspaces and ask each one in turn.
   */
  async listRepositories(
    credentials: GitCredentials,
  ): Promise<GitRemoteRepository[]> {
    const slugs = await this.listWorkspaceSlugs(credentials);

    const repos: GitRemoteRepository[] = [];
    const seen = new Set<string>();

    for (const slug of slugs) {
      const found = await this.paginate<BitbucketRepository>(
        `${API_BASE}/repositories/${encodeURIComponent(slug)}?role=member&pagelen=100&sort=-updated_on`,
        credentials,
      );

      for (const repo of found) {
        // A repo can surface under more than one workspace membership; the
        // uuid is what the upsert keys on, so drop duplicates here.
        if (seen.has(repo.uuid)) continue;
        seen.add(repo.uuid);

        repos.push({
          providerRepoId: repo.uuid,
          name: repo.name,
          fullName: repo.full_name,
          description: repo.description || undefined,
          private: repo.is_private,
          htmlUrl:
            repo.links?.html?.href ?? `https://bitbucket.org/${repo.full_name}`,
          cloneUrl: repo.links?.clone?.find((link) => link.name === 'https')
            ?.href,
          language: repo.language || undefined,
          // Bitbucket has no stars, so every repo sorts equally in the UI.
          starsCount: 0,
          defaultBranch: repo.mainbranch?.name,
        });
      }
    }

    return repos;
  }

  /**
   * The slugs of every workspace the credential can see, via whichever of the
   * known endpoints Atlassian has not yet retired.
   */
  private async listWorkspaceSlugs(
    credentials: GitCredentials,
  ): Promise<string[]> {
    const retired: string[] = [];

    for (const endpoint of WORKSPACE_ENDPOINTS) {
      try {
        const items = await this.paginate<BitbucketWorkspaceItem>(
          endpoint,
          credentials,
        );

        const slugs = items
          .map((item) => item.slug ?? item.workspace?.slug)
          .filter((slug): slug is string => !!slug);

        return [...new Set(slugs)];
      } catch (err) {
        if (err instanceof GoneError) {
          retired.push(new URL(endpoint).pathname);
          continue;
        }
        throw err;
      }
    }

    throw new BadRequestException(
      `Bitbucket has retired every workspace-listing endpoint this app knows about (${retired.join(', ')}). Repository sync needs a supported replacement — check the Bitbucket Cloud changelog for CHANGE-2770.`,
    );
  }

  /** Follows Bitbucket's `next` cursor until the collection is exhausted. */
  private async paginate<T>(
    firstUrl: string,
    credentials: GitCredentials,
  ): Promise<T[]> {
    const items: T[] = [];
    let url: string | undefined = firstUrl;

    while (url) {
      const page: BitbucketPage<T> = await this.request(url, credentials);
      items.push(...(page.values ?? []));
      url = page.next;
    }

    return items;
  }

  buildAuthenticatedCloneUrl(
    cloneUrl: string,
    credentials: GitCredentials,
  ): string {
    const url = new URL(cloneUrl);
    // Bitbucket rejects the `https://<token>@host` form GitHub accepts: it
    // always wants a user part. Both of these are static logins, which avoids
    // depending on the case-sensitive Bitbucket username.
    const user =
      credentials.tokenType === 'api_token'
        ? 'x-bitbucket-api-token-auth'
        : 'x-token-auth';

    return `https://${user}:${encodeURIComponent(credentials.accessToken)}@${url.host}${url.pathname}`;
  }

  private authorizationHeader(credentials: GitCredentials): string {
    // API tokens go over Basic auth as `<atlassian email>:<token>`. OAuth
    // access tokens, if we ever add that flow, are bearer tokens instead.
    if (credentials.tokenType === 'api_token') {
      const basic = Buffer.from(
        `${credentials.login}:${credentials.accessToken}`,
        'utf8',
      ).toString('base64');
      return `Basic ${basic}`;
    }
    return `Bearer ${credentials.accessToken}`;
  }

  private async request<T>(
    url: string,
    credentials: GitCredentials,
  ): Promise<T> {
    const response = await fetch(url, {
      headers: {
        Authorization: this.authorizationHeader(credentials),
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      const detail = await this.readErrorMessage(response);
      const path = new URL(url).pathname;

      // Bitbucket answers 410 Gone when the credential itself is a retired
      // mechanism (an app password) or when the token lacks the scope that
      // grants the endpoint — not the 403 you would expect.
      if (response.status === 410) {
        throw new GoneError(
          `Bitbucket has retired ${path}${detail}. This endpoint needs to be replaced with a supported one — see the changelog entry named in the message.`,
        );
      }

      if (response.status === 401 || response.status === 403) {
        throw new BadRequestException(
          `Bitbucket rejected those credentials${detail}. The username must be your Atlassian account email, and the token needs ${REQUIRED_SCOPES.join(', ')}.`,
        );
      }

      throw new BadRequestException(
        `Bitbucket request to ${path} failed (${response.status})${detail}`,
      );
    }

    return (await response.json()) as T;
  }

  /** Bitbucket puts a human-readable reason in the body; surface it. */
  private async readErrorMessage(response: Response): Promise<string> {
    try {
      const body = (await response.text()).trim();
      if (!body) return '';

      try {
        const parsed = JSON.parse(body) as {
          error?: { message?: string; detail?: string };
        };
        const message = parsed.error?.message ?? parsed.error?.detail;
        if (message) return `: ${message}`;
      } catch {
        // Not JSON — fall through to the raw body.
      }

      return `: ${body.slice(0, 300)}`;
    } catch {
      return '';
    }
  }
}
