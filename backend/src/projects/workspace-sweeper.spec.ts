import * as path from 'path';
import {
  classifyWorkspaceDirs,
  isUnsafeSweepBase,
  planSweep,
  workspaceKey,
  WorkspaceDir,
} from './workspace-sweeper';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const B1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const always = () => true;

describe('classifyWorkspaceDirs', () => {
  const base = '/tmp/ws';

  it('treats UUID top-level folders as projects, but never `boards`', () => {
    const dirs = classifyWorkspaceDirs(base, [P1, 'boards', P2], [], always);
    expect(dirs.map((d) => d.key)).toEqual([`project:${P1}`, `project:${P2}`]);
    expect(dirs[0].dir).toBe(path.join(base, P1));
  });

  it('treats UUID folders under boards/ as boards', () => {
    const dirs = classifyWorkspaceDirs(base, ['boards'], [B1, B2], always);
    expect(dirs).toEqual([
      {
        key: `board:${B1}`,
        kind: 'board',
        id: B1,
        dir: path.join(base, 'boards', B1),
      },
      {
        key: `board:${B2}`,
        kind: 'board',
        id: B2,
        dir: path.join(base, 'boards', B2),
      },
    ]);
  });

  it('skips hidden, unsafe and non-UUID names', () => {
    const dirs = classifyWorkspaceDirs(
      base,
      ['.cache', '..', '', 'src', 'node_modules', 'dist', P1],
      ['.tmp', '..', 'b', B1],
      always,
    );
    expect(dirs.map((d) => d.key)).toEqual([`project:${P1}`, `board:${B1}`]);
  });

  it('skips a board folder that carries no clone marker', () => {
    const marked = path.join(base, 'boards', B2);
    const dirs = classifyWorkspaceDirs(
      base,
      [],
      [B1, B2],
      (dir) => dir === marked,
    );
    expect(dirs.map((d) => d.key)).toEqual([`board:${B2}`]);
  });

  it('keeps project and board keys distinct for the same id', () => {
    const dirs = classifyWorkspaceDirs(base, [P1], [P1], always);
    expect(dirs.map((d) => d.key)).toEqual([
      workspaceKey('project', P1),
      workspaceKey('board', P1),
    ]);
  });
});

describe('isUnsafeSweepBase', () => {
  it('refuses the filesystem root, home and cwd', () => {
    expect(isUnsafeSweepBase('/', '/home/u', '/srv/app')).toBe(true);
    expect(isUnsafeSweepBase('/home/u/', '/home/u', '/srv/app')).toBe(true);
    expect(isUnsafeSweepBase('/srv/app', '/home/u', '/srv/app')).toBe(true);
  });

  it('allows a dedicated folder', () => {
    expect(
      isUnsafeSweepBase(
        '/home/u/.aiproject-manager/workspaces',
        '/home/u',
        '/srv/app',
      ),
    ).toBe(false);
  });
});

describe('planSweep', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = 100 * DAY;
  const entry = (
    kind: 'project' | 'board',
    id: string,
    ageDays: number,
    bytes: number,
  ): WorkspaceDir & { mtimeMs: number; bytes: number } => ({
    key: workspaceKey(kind, id),
    kind,
    id,
    dir: `/ws/${kind}/${id}`,
    mtimeMs: now - ageDays * DAY,
    bytes,
  });

  function run(
    entries: ReturnType<typeof entry>[],
    evictKinds: ('project' | 'board')[],
    maxBytes: number,
  ): string[] {
    const dropped: string[] = [];
    planSweep(entries, { now, maxAgeDays: 14, maxBytes, evictKinds }, (e) => {
      dropped.push(e.key);
      return true;
    });
    return dropped;
  }

  it('a board-only sweep never evicts a stale project workspace', () => {
    const dropped = run(
      [entry('project', P1, 30, 10), entry('board', B1, 30, 10)],
      ['board'],
      1000,
    );
    expect(dropped).toEqual([`board:${B1}`]);
  });

  it('a board-only sweep counts project bytes but drops only boards', () => {
    // Project is the oldest and alone exceeds most of the budget.
    const dropped = run(
      [
        entry('project', P1, 10, 60),
        entry('board', B1, 5, 30),
        entry('board', B2, 1, 30),
      ],
      ['board'],
      100,
    );
    expect(dropped).toEqual([`board:${B1}`]);
  });

  it('a board-only sweep stops when only projects are left over budget', () => {
    const dropped = run(
      [entry('project', P1, 10, 200), entry('board', B1, 5, 30)],
      ['board'],
      100,
    );
    expect(dropped).toEqual([`board:${B1}`]);
  });

  it('a full sweep still evicts stale and over-budget projects', () => {
    expect(
      run(
        [entry('project', P1, 30, 10), entry('board', B1, 1, 10)],
        ['project', 'board'],
        1000,
      ),
    ).toEqual([`project:${P1}`]);
    expect(
      run(
        [entry('project', P2, 10, 80), entry('board', B1, 1, 80)],
        ['project', 'board'],
        100,
      ),
    ).toEqual([`project:${P2}`]);
  });

  it('keeps the total when a drop fails', () => {
    const dropped: string[] = [];
    planSweep(
      [entry('board', B1, 10, 80), entry('board', B2, 5, 80)],
      { now, maxAgeDays: 14, maxBytes: 100, evictKinds: ['board'] },
      (e) => {
        dropped.push(e.key);
        return e.id !== B1; // B1 is busy
      },
    );
    expect(dropped).toEqual([`board:${B1}`, `board:${B2}`]);
  });
});
