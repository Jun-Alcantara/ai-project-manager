import { BitbucketProvider } from './bitbucket.provider';
import { GitCredentials } from './git-provider.interface';

const credentials: GitCredentials = {
  accessToken: 'token',
  login: 'someone@example.com',
  tokenType: 'api_token',
};

const GONE = {
  type: 'error',
  error: { message: 'CHANGE-2770 - Functionality has been deprecated' },
};

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(JSON.stringify(body)),
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

/** Answers each request from `routes`, matched by substring of the URL. */
function mockFetch(routes: { match: string; status: number; body: unknown }[]) {
  const calls: string[] = [];

  const fetchMock = jest.fn((url: string) => {
    calls.push(url);
    const route = routes.find((r) => url.includes(r.match));
    if (!route) {
      return Promise.resolve(jsonResponse(404, { error: { message: 'nope' } }));
    }
    return Promise.resolve(jsonResponse(route.status, route.body));
  });

  global.fetch = fetchMock;
  return calls;
}

describe('BitbucketProvider', () => {
  let provider: BitbucketProvider;
  const originalFetch = global.fetch;

  beforeEach(() => {
    provider = new BitbucketProvider();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  describe('listRepositories', () => {
    it('falls through to the next workspace endpoint when one is retired', async () => {
      const calls = mockFetch([
        { match: '/user/workspaces', status: 410, body: GONE },
        {
          match: '/user/permissions/workspaces',
          status: 200,
          // This endpoint nests the workspace inside a membership object.
          body: { values: [{ workspace: { slug: 'acme' } }] },
        },
        {
          match: '/repositories/acme',
          status: 200,
          body: {
            values: [
              {
                uuid: '{repo-1}',
                name: 'api',
                full_name: 'acme/api',
                is_private: true,
                mainbranch: { name: 'main' },
                links: {
                  html: { href: 'https://bitbucket.org/acme/api' },
                  clone: [
                    {
                      name: 'https',
                      href: 'https://bitbucket.org/acme/api.git',
                    },
                  ],
                },
              },
            ],
          },
        },
      ]);

      const repos = await provider.listRepositories(credentials);

      expect(calls.some((url) => url.includes('/user/workspaces'))).toBe(true);
      expect(repos).toHaveLength(1);
      expect(repos[0]).toMatchObject({
        providerRepoId: '{repo-1}',
        fullName: 'acme/api',
        private: true,
        defaultBranch: 'main',
        cloneUrl: 'https://bitbucket.org/acme/api.git',
        starsCount: 0,
      });
    });

    it('deduplicates a repo visible through two workspaces', async () => {
      mockFetch([
        {
          match: '/user/workspaces',
          status: 200,
          body: { values: [{ slug: 'one' }, { slug: 'two' }] },
        },
        {
          match: '/repositories/one',
          status: 200,
          body: {
            values: [
              {
                uuid: '{shared}',
                name: 'shared',
                full_name: 'one/shared',
                is_private: false,
                links: {},
              },
            ],
          },
        },
        {
          match: '/repositories/two',
          status: 200,
          body: {
            values: [
              {
                uuid: '{shared}',
                name: 'shared',
                full_name: 'one/shared',
                is_private: false,
                links: {},
              },
            ],
          },
        },
      ]);

      const repos = await provider.listRepositories(credentials);

      expect(repos).toHaveLength(1);
    });

    it('reports clearly when every workspace endpoint is retired', async () => {
      mockFetch([
        { match: '/workspaces', status: 410, body: GONE },
        { match: '/user/permissions/workspaces', status: 410, body: GONE },
      ]);

      await expect(provider.listRepositories(credentials)).rejects.toThrow(
        /retired every workspace-listing endpoint/,
      );
    });

    it('follows the next cursor across pages', async () => {
      const fetchMock = jest.fn((url: string) => {
        if (url.includes('/user/workspaces')) {
          return Promise.resolve(
            jsonResponse(200, { values: [{ slug: 'acme' }] }),
          );
        }
        if (url.includes('page2')) {
          return Promise.resolve(
            jsonResponse(200, {
              values: [
                {
                  uuid: '{b}',
                  name: 'b',
                  full_name: 'acme/b',
                  is_private: false,
                  links: {},
                },
              ],
            }),
          );
        }
        return Promise.resolve(
          jsonResponse(200, {
            values: [
              {
                uuid: '{a}',
                name: 'a',
                full_name: 'acme/a',
                is_private: false,
                links: {},
              },
            ],
            next: 'https://api.bitbucket.org/2.0/repositories/acme?page2',
          }),
        );
      });
      global.fetch = fetchMock;

      const repos = await provider.listRepositories(credentials);

      expect(repos.map((r) => r.fullName)).toEqual(['acme/a', 'acme/b']);
    });
  });

  describe('buildAuthenticatedCloneUrl', () => {
    it('uses the static api-token login rather than the username', () => {
      const url = provider.buildAuthenticatedCloneUrl(
        'https://bitbucket.org/acme/api.git',
        credentials,
      );

      expect(url).toBe(
        'https://x-bitbucket-api-token-auth:token@bitbucket.org/acme/api.git',
      );
    });
  });
});
