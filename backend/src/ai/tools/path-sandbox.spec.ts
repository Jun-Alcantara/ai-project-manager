import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { resolveSafeWritePath } from './path-sandbox';

describe('resolveSafeWritePath', () => {
  let base: string;
  let root: string;
  let outside: string;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-'));
    root = path.join(base, 'boards', 'b1');
    outside = path.join(base, 'boards', 'b2');
    fs.mkdirSync(path.join(root, 'api'), { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('returns the target and creates missing parent folders', () => {
    const target = resolveSafeWritePath(root, 'api/docs/new/x.md');
    expect(target).toBe(path.join(root, 'api', 'docs', 'new', 'x.md'));
    expect(fs.statSync(path.dirname(target)).isDirectory()).toBe(true);
  });

  it('refuses a path that resolves outside the root', () => {
    expect(() => resolveSafeWritePath(root, '../b2/x.md')).toThrow(
      /outside the workspace/,
    );
  });

  it('refuses a write through a symlinked folder that leaves the root', () => {
    fs.symlinkSync(outside, path.join(root, 'api', 'docs'));
    expect(() => resolveSafeWritePath(root, 'api/docs/x.md')).toThrow(
      /outside the workspace/,
    );
    expect(() => resolveSafeWritePath(root, 'api/docs/deep/x.md')).toThrow(
      /outside the workspace/,
    );
    expect(fs.existsSync(path.join(outside, 'deep'))).toBe(false);
  });

  it('allows a symlinked folder that stays inside the root', () => {
    fs.mkdirSync(path.join(root, 'api', 'real'));
    fs.symlinkSync(
      path.join(root, 'api', 'real'),
      path.join(root, 'api', 'docs'),
    );
    expect(resolveSafeWritePath(root, 'api/docs/x.md')).toBe(
      path.join(root, 'api', 'docs', 'x.md'),
    );
  });

  it('refuses a target file that is itself a symlink', () => {
    fs.writeFileSync(path.join(outside, 'x.md'), 'theirs');
    fs.symlinkSync(path.join(outside, 'x.md'), path.join(root, 'api', 'x.md'));
    expect(() => resolveSafeWritePath(root, 'api/x.md')).toThrow(/symlink/);
  });

  it('refuses a dangling symlink folder', () => {
    fs.symlinkSync(path.join(base, 'gone'), path.join(root, 'api', 'docs'));
    expect(() => resolveSafeWritePath(root, 'api/docs/x.md')).toThrow();
  });
});
