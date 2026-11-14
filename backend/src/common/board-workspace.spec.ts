import * as path from 'path';
import {
  boardWriteRefusal,
  describeBoardRepos,
  formatBoardReposForPrompt,
  formatRepositoriesTemplateValue,
} from './board-workspace';

const ROOT = path.join('/ws', 'boards', 'board-1');
const links = [
  { repositoryId: 'r1', fullName: 'acme/api' },
  { repositoryId: 'r2', fullName: 'acme/web' },
];

function manifest(repos: unknown[], boardId = 'board-1') {
  return { boardId, repos };
}

describe('describeBoardRepos', () => {
  it('marks a repo cloned when the manifest says so and .git is there', () => {
    const repos = describeBoardRepos(
      ROOT,
      'board-1',
      links,
      manifest([
        { repositoryId: 'r1', folder: 'api', status: 'cloned', branch: 'main' },
        { repositoryId: 'r2', folder: 'web', status: 'failed', branch: null },
      ]),
      () => true,
    );
    expect(repos).toEqual([
      {
        repositoryId: 'r1',
        fullName: 'acme/api',
        folder: 'api',
        dir: path.join(ROOT, 'api'),
        cloned: true,
        branch: 'main',
      },
      {
        repositoryId: 'r2',
        fullName: 'acme/web',
        folder: 'web',
        dir: path.join(ROOT, 'web'),
        cloned: false,
        branch: null,
      },
    ]);
  });

  it('is not cloned when the folder has no .git', () => {
    const [repo] = describeBoardRepos(
      ROOT,
      'board-1',
      links.slice(0, 1),
      manifest([{ repositoryId: 'r1', folder: 'api', status: 'cloned' }]),
      () => false,
    );
    expect(repo.cloned).toBe(false);
  });

  it('lists nothing as cloned with no manifest', () => {
    const repos = describeBoardRepos(ROOT, 'board-1', links, null, () => true);
    expect(repos.every((r) => !r.cloned && r.folder === null)).toBe(true);
  });

  it('ignores a manifest written for another board', () => {
    const repos = describeBoardRepos(
      ROOT,
      'board-1',
      links,
      manifest(
        [{ repositoryId: 'r1', folder: 'api', status: 'cloned' }],
        'board-2',
      ),
      () => true,
    );
    expect(repos[0].cloned).toBe(false);
  });

  it('drops unsafe or hidden folder names from the manifest', () => {
    const repos = describeBoardRepos(
      ROOT,
      'board-1',
      links,
      manifest([
        { repositoryId: 'r1', folder: '../escape', status: 'cloned' },
        { repositoryId: 'r2', folder: '.clone-logs', status: 'cloned' },
      ]),
      () => true,
    );
    expect(repos.map((r) => r.cloned)).toEqual([false, false]);
    expect(repos.map((r) => r.dir)).toEqual([null, null]);
  });

  it('leaves out a repo on disk that is no longer linked', () => {
    const repos = describeBoardRepos(
      ROOT,
      'board-1',
      links.slice(0, 1),
      manifest([
        { repositoryId: 'r1', folder: 'api', status: 'cloned' },
        { repositoryId: 'gone', folder: 'old', status: 'cloned' },
      ]),
      () => true,
    );
    expect(repos.map((r) => r.repositoryId)).toEqual(['r1']);
  });
});

describe('prompt formatting', () => {
  const repos = describeBoardRepos(
    ROOT,
    'board-1',
    links,
    manifest([
      { repositoryId: 'r1', folder: 'api', status: 'cloned', branch: 'main' },
    ]),
    () => true,
  );

  it('lists cloned folders and names the unreadable ones', () => {
    const text = formatBoardReposForPrompt(repos);
    expect(text).toContain('`./api/` — acme/api');
    expect(text).toContain('not cloned, so not readable: acme/web');
  });

  it('says so when nothing is cloned', () => {
    expect(formatBoardReposForPrompt([])).toBe(
      'No repository is cloned in this workspace yet.',
    );
  });

  it('renders {{repositories}} as folder → fullName', () => {
    expect(formatRepositoriesTemplateValue(repos)).toBe('api → acme/api');
    expect(formatRepositoriesTemplateValue([])).toBe(
      '(no repository cloned yet)',
    );
  });
});

describe('boardWriteRefusal', () => {
  it.each(['docs/notes.md', 'api/docs/spec.md', 'notes.md'])('allows %s', (p) =>
    expect(boardWriteRefusal(p)).toBeNull(),
  );

  it.each([
    '.clone-logs/api.md',
    '.CLONE-LOGS/x.md',
    '.clone-session.json',
    'AGENTS.md',
    './agents.md',
    '../x.md',
    '',
  ])('refuses %s', (p) => expect(boardWriteRefusal(p)).not.toBeNull());

  it('allows an AGENTS.md inside a repo folder', () => {
    expect(boardWriteRefusal('api/AGENTS.md')).toBeNull();
  });
});
