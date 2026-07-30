import {
  normalizeGitRemote,
  normalizeWorkspacePath,
  workspaceBasename,
} from './workspace-links.service';

describe('normalizeWorkspacePath', () => {
  it('strips trailing separators so one directory is one workspace', () => {
    expect(normalizeWorkspacePath('/home/jun/api/')).toBe('/home/jun/api');
    expect(normalizeWorkspacePath('/home/jun/api')).toBe('/home/jun/api');
    expect(normalizeWorkspacePath('C:\\work\\api\\')).toBe('C:\\work\\api');
  });

  it('preserves case, which is significant on Linux', () => {
    expect(normalizeWorkspacePath('/home/jun/API')).toBe('/home/jun/API');
  });

  it('does not reduce the filesystem root to an empty string', () => {
    expect(normalizeWorkspacePath('/')).toBe('/');
  });

  it('treats blank input as absent', () => {
    expect(normalizeWorkspacePath('   ')).toBe('');
  });
});

describe('normalizeGitRemote', () => {
  it('reduces every spelling of one remote to the same key', () => {
    const expected = 'github.com/owner/repo';
    for (const remote of [
      'git@github.com:owner/repo.git',
      'https://github.com/owner/repo.git',
      'https://github.com/owner/repo',
      'ssh://git@github.com/owner/repo.git',
      'https://user@github.com/owner/repo',
      'GitHub.com/Owner/Repo',
    ]) {
      expect(normalizeGitRemote(remote)).toBe(expected);
    }
  });

  it('keeps a port from being mistaken for an scp-style path', () => {
    expect(
      normalizeGitRemote('ssh://git@git.example.com:2222/owner/repo.git'),
    ).toBe('git.example.com:2222/owner/repo');
  });

  it('returns null for absent or blank remotes', () => {
    expect(normalizeGitRemote(null)).toBeNull();
    expect(normalizeGitRemote(undefined)).toBeNull();
    expect(normalizeGitRemote('  ')).toBeNull();
  });
});

describe('workspaceBasename', () => {
  it('returns the last segment for suggesting a project by name', () => {
    expect(workspaceBasename('/Users/jun/parlon/api')).toBe('api');
    expect(workspaceBasename('/Users/jun/parlon/api/')).toBe('api');
    expect(workspaceBasename('C:\\work\\parlon-web')).toBe('parlon-web');
  });
});
