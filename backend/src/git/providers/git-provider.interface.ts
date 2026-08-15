import { GitProviderKey } from '../../entities/git-account.entity';

/** The decrypted credential for one connected account. */
export interface GitCredentials {
  accessToken: string;
  /**
   * The login half, for providers that authenticate as `login:token`. Bitbucket
   * wants the Atlassian account email here; GitHub ignores it.
   */
  login: string;
  tokenType: string;
}

export interface GitAccountProfile {
  /** The provider's own account id, as text. */
  providerAccountId: string;
  username: string;
  avatarUrl?: string;
}

/** One repository as the provider reports it, already flattened. */
export interface GitRemoteRepository {
  providerRepoId: string;
  name: string;
  fullName: string;
  description?: string;
  private: boolean;
  htmlUrl: string;
  cloneUrl?: string;
  language?: string;
  starsCount: number;
  defaultBranch?: string;
}

export interface GitProvider {
  readonly key: GitProviderKey;

  /** Human-readable name, used in error messages. */
  readonly label: string;

  /** Verifies a credential and returns who it belongs to. */
  getProfile(credentials: GitCredentials): Promise<GitAccountProfile>;

  /** Every repository the credential can reach, following pagination. */
  listRepositories(credentials: GitCredentials): Promise<GitRemoteRepository[]>;

  /**
   * Injects the credential into an HTTPS clone URL. Providers differ here:
   * GitHub takes the token as the username, Bitbucket needs a user part.
   */
  buildAuthenticatedCloneUrl(
    cloneUrl: string,
    credentials: GitCredentials,
  ): string;
}
