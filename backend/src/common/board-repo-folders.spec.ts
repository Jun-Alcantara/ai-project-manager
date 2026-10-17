import * as path from 'path';
import {
  assignBoardRepoFolders,
  resolveBoardRepoDir,
  slugifyRepoSegment,
} from './board-repo-folders';
import {
  resolveBoardWorkspaceRoot,
  resolveWorkspaceBase,
} from './workspace-path';

const repo = (id: string, fullName: string) => ({
  id,
  fullName,
  name: fullName.split('/').pop()!,
});

describe('slugifyRepoSegment', () => {
  it('lower-cases and keeps safe characters', () => {
    expect(slugifyRepoSegment('My.Repo_name-1')).toBe('my.repo_name-1');
  });

  it('replaces unsafe characters and collapses runs', () => {
    expect(slugifyRepoSegment('a b//c\\d  e')).toBe('a-b-c-d-e');
  });

  it('never yields a hidden, dot or empty name', () => {
    expect(slugifyRepoSegment('..')).toBe('repo');
    expect(slugifyRepoSegment('.')).toBe('repo');
    expect(slugifyRepoSegment('')).toBe('repo');
    expect(slugifyRepoSegment('../../etc')).toBe('etc');
    expect(slugifyRepoSegment('.github')).toBe('github');
    expect(slugifyRepoSegment('---x---')).toBe('x');
  });

  it('caps length', () => {
    expect(slugifyRepoSegment('a'.repeat(300)).length).toBeLessThanOrEqual(80);
  });
});

describe('assignBoardRepoFolders', () => {
  it('uses the repository name when it is unique', () => {
    const folders = assignBoardRepoFolders([
      repo('1', 'acme/web'),
      repo('2', 'acme/api'),
    ]);
    expect(folders.get('1')).toBe('web');
    expect(folders.get('2')).toBe('api');
  });

  it('prefixes the owner for every repository whose name collides', () => {
    const folders = assignBoardRepoFolders([
      repo('1', 'acme/app'),
      repo('2', 'other/app'),
      repo('3', 'acme/docs'),
    ]);
    expect(folders.get('1')).toBe('acme-app');
    expect(folders.get('2')).toBe('other-app');
    expect(folders.get('3')).toBe('docs');
  });

  it('treats names that differ only by case as a collision', () => {
    const folders = assignBoardRepoFolders([
      repo('1', 'acme/App'),
      repo('2', 'other/app'),
    ]);
    expect(folders.get('1')).toBe('acme-app');
    expect(folders.get('2')).toBe('other-app');
  });

  it('suffixes when the owner prefix still collides', () => {
    // Same full name, e.g. GitHub and Bitbucket copies.
    const folders = assignBoardRepoFolders([
      repo('1', 'acme/app'),
      repo('2', 'acme/app'),
      repo('3', 'x/acme-app'),
    ]);
    const values = [...folders.values()];
    expect(new Set(values).size).toBe(3);
    expect(folders.get('1')).toBe('acme-app');
    expect(folders.get('2')).toBe('acme-app-2');
  });

  it('avoids the AGENTS.md name the clone writes at the root', () => {
    const folders = assignBoardRepoFolders([repo('1', 'acme/AGENTS.md')]);
    expect(folders.get('1')).toBe('agents.md-2');
  });

  it('never produces a folder that escapes the board root', () => {
    const root = '/tmp/ws/boards/b1';
    const folders = assignBoardRepoFolders([
      { id: '1', name: '..', fullName: '../..' },
      { id: '2', name: '../../etc/passwd', fullName: 'x/../../etc/passwd' },
      { id: '3', name: '/abs', fullName: '/abs' },
    ]);
    for (const folder of folders.values()) {
      const dir = resolveBoardRepoDir(root, folder);
      expect(path.dirname(dir)).toBe(root);
      expect(folder.startsWith('.')).toBe(false);
    }
  });
});

describe('resolveBoardRepoDir', () => {
  const root = '/tmp/ws/boards/b1';

  it('joins a safe folder', () => {
    expect(resolveBoardRepoDir(root, 'web')).toBe(path.join(root, 'web'));
  });

  it.each(['..', '.', '', '../x', 'a/b', 'a\\b', '.git', '/etc'])(
    'rejects %p',
    (folder) => {
      expect(() => resolveBoardRepoDir(root, folder)).toThrow();
    },
  );
});

describe('resolveBoardWorkspaceRoot', () => {
  it('nests the board under <base>/boards', () => {
    expect(resolveBoardWorkspaceRoot('/tmp/ws', 'abc')).toBe(
      path.join(resolveWorkspaceBase('/tmp/ws'), 'boards', 'abc'),
    );
  });

  it.each(['..', '.', '', '../x', 'a/b', '.hidden'])(
    'rejects board id %p',
    (id) => {
      expect(() => resolveBoardWorkspaceRoot('/tmp/ws', id)).toThrow();
    },
  );
});
