import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Repository } from 'typeorm';
import { BoardWorkspaceResolver } from './board-workspace-resolver';
import type { KanbanBoard } from '../entities/kanban-board.entity';
import type { BoardRepository } from '../entities/board-repository.entity';
import { NO_CLONED_REPO_MESSAGE } from '../common/board-workspace';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const BOARD = '22222222-2222-4222-8222-222222222222';
const OTHER_BOARD = '33333333-3333-4333-8333-333333333333';

describe('BoardWorkspaceResolver', () => {
  let base: string;
  let boards: { findOne: jest.Mock };
  let links: { find: jest.Mock };
  let resolver: BoardWorkspaceResolver;

  const boardRoot = () => path.join(base, 'boards', BOARD);

  function writeClone(repos: { id: string; folder: string; git: boolean }[]) {
    const root = boardRoot();
    fs.mkdirSync(path.join(root, '.clone-logs'), { recursive: true });
    for (const repo of repos) {
      fs.mkdirSync(path.join(root, repo.folder), { recursive: true });
      if (repo.git) fs.mkdirSync(path.join(root, repo.folder, '.git'));
    }
    fs.writeFileSync(
      path.join(root, '.clone-session.json'),
      JSON.stringify({
        boardId: BOARD,
        projectId: PROJECT,
        status: 'completed',
        repos: repos.map((r) => ({
          repositoryId: r.id,
          fullName: `acme/${r.folder}`,
          folder: r.folder,
          status: 'cloned',
          branch: 'main',
        })),
      }),
    );
  }

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'board-ws-'));
    boards = {
      findOne: jest.fn(
        ({ where }: { where: { id?: string; projectId: string } }) =>
          Promise.resolve(
            where.projectId === PROJECT && (where.id ?? BOARD) === BOARD
              ? { id: BOARD, projectId: PROJECT, name: 'Web' }
              : null,
          ),
      ),
    };
    links = {
      find: jest.fn(() =>
        Promise.resolve([
          { repositoryId: 'r1', repository: { fullName: 'acme/api' } },
          { repositoryId: 'r2', repository: { fullName: 'acme/web' } },
        ]),
      ),
    };
    const config = {
      get: jest.fn((key: string) =>
        key === 'WORKSPACE_ROOT' ? base : undefined,
      ),
    } as unknown as ConfigService;
    resolver = new BoardWorkspaceResolver(
      boards as unknown as Repository<KanbanBoard>,
      links as unknown as Repository<BoardRepository>,
      config,
    );
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('reads the board root and which repos are cloned', async () => {
    writeClone([
      { id: 'r1', folder: 'api', git: true },
      { id: 'r2', folder: 'web', git: false },
    ]);
    const ws = await resolver.resolveBoardWorkspace(PROJECT, BOARD);
    expect(ws.root).toBe(boardRoot());
    expect(ws.boardName).toBe('Web');
    expect(ws.repos.map((r) => [r.folder, r.cloned])).toEqual([
      ['api', true],
      ['web', false],
    ]);
    expect(ws.clonedRepos.map((r) => r.dir)).toEqual([
      path.join(boardRoot(), 'api'),
    ]);
  });

  it('never points at the project folder', async () => {
    fs.mkdirSync(path.join(base, PROJECT, '.git'), { recursive: true });
    const ws = await resolver.resolveBoardWorkspace(PROJECT, BOARD);
    expect(ws.root.startsWith(path.join(base, 'boards'))).toBe(true);
    expect(ws.clonedRepos).toEqual([]);
  });

  it('404s for a board in another project', async () => {
    await expect(
      resolver.resolveBoardWorkspace(PROJECT, OTHER_BOARD),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('404s for a malformed board id without querying', async () => {
    await expect(
      resolver.resolveBoardWorkspace(PROJECT, '../etc'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(boards.findOne).not.toHaveBeenCalled();
  });

  it('requireClonedWorkspace 400s when nothing is cloned', async () => {
    const err = await resolver
      .requireClonedWorkspace(PROJECT, BOARD)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).message).toBe(NO_CLONED_REPO_MESSAGE);
  });

  it('requireClonedWorkspace passes with one cloned repo', async () => {
    writeClone([{ id: 'r1', folder: 'api', git: true }]);
    const ws = await resolver.requireClonedWorkspace(PROJECT, BOARD);
    expect(ws.clonedRepos).toHaveLength(1);
  });

  it('treats an unreadable manifest as nothing cloned', async () => {
    fs.mkdirSync(boardRoot(), { recursive: true });
    fs.writeFileSync(path.join(boardRoot(), '.clone-session.json'), '{oops');
    const ws = await resolver.resolveBoardWorkspace(PROJECT, BOARD);
    expect(ws.clonedRepos).toEqual([]);
  });

  it('firstBoardId asks for the oldest board', async () => {
    await expect(resolver.firstBoardId(PROJECT)).resolves.toBe(BOARD);
    expect(boards.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ order: { createdAt: 'ASC', id: 'ASC' } }),
    );
  });
});
