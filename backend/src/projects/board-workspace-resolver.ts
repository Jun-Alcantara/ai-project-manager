import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { Repository } from 'typeorm';
import { KanbanBoard } from '../entities/kanban-board.entity';
import { BoardRepository } from '../entities/board-repository.entity';
import { resolveBoardWorkspaceRoot } from '../common/workspace-path';
import { BOARD_CLONE_MANIFEST } from '../common/board-repo-folders';
import {
  NO_CLONED_REPO_MESSAGE,
  describeBoardRepos,
  type BoardWorkspace,
} from '../common/board-workspace';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The one place every AI path learns which folder it reads and what is in
 * it: a board's root under `<base>/boards/<boardId>` and the repositories the
 * last clone left there. There is deliberately no project-folder fallback —
 * a board with nothing cloned says so instead of reading something else.
 *
 * Kept free of GitService (and so of octokit) so it can be unit tested.
 */
@Injectable()
export class BoardWorkspaceResolver {
  private readonly logger = new Logger(BoardWorkspaceResolver.name);

  constructor(
    @InjectRepository(KanbanBoard)
    private readonly boardRepo: Repository<KanbanBoard>,
    @InjectRepository(BoardRepository)
    private readonly linkRepo: Repository<BoardRepository>,
    private readonly configService: ConfigService,
  ) {}

  /** The board, or 404 when it is not a board of `projectId`. */
  async findBoardInProject(
    projectId: string,
    boardId: string,
  ): Promise<KanbanBoard> {
    // Checked first so a malformed id is a 404, not a Postgres cast error.
    if (!UUID_RE.test(boardId ?? '') || !UUID_RE.test(projectId ?? '')) {
      throw new NotFoundException('Board not found');
    }
    const board = await this.boardRepo.findOne({
      where: { id: boardId, projectId },
    });
    if (!board) throw new NotFoundException('Board not found');
    return board;
  }

  /**
   * The project's first board — by creation time, since boards have no
   * position — or null when it has none. Used where something needs a board
   * and has no way to ask (Slack, the chat-session backfill).
   */
  async firstBoardId(projectId: string): Promise<string | null> {
    const board = await this.boardRepo.findOne({
      select: { id: true },
      where: { projectId },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    return board?.id ?? null;
  }

  /**
   * The board's workspace: its root and every linked repository, with where
   * each one is on disk and whether it is usable. 404 when the board is not
   * in the project. Never throws for an empty or missing folder — that is
   * `clonedRepos: []`.
   */
  async resolveBoardWorkspace(
    projectId: string,
    boardId: string,
  ): Promise<BoardWorkspace> {
    const board = await this.findBoardInProject(projectId, boardId);
    const root = resolveBoardWorkspaceRoot(
      this.configService.get<string>('WORKSPACE_ROOT'),
      board.id,
    );
    const links = await this.linkRepo.find({
      where: { boardId: board.id },
      relations: { repository: true },
      order: { position: 'ASC', createdAt: 'ASC' },
    });

    const repos = describeBoardRepos(
      root,
      board.id,
      links.map((link) => ({
        repositoryId: link.repositoryId,
        fullName: link.repository?.fullName ?? link.repositoryId,
      })),
      this.readManifest(root),
      (dir) => fs.existsSync(path.join(dir, '.git')),
    );
    const clonedRepos = repos.filter((r) => r.cloned);

    if (clonedRepos.length > 0) this.touch(root);

    return {
      projectId,
      boardId: board.id,
      boardName: board.name,
      root,
      repos,
      clonedRepos,
    };
  }

  /** `resolveBoardWorkspace`, but 400 when nothing on the board is cloned. */
  async requireClonedWorkspace(
    projectId: string,
    boardId: string,
  ): Promise<BoardWorkspace> {
    const workspace = await this.resolveBoardWorkspace(projectId, boardId);
    if (workspace.clonedRepos.length === 0) {
      throw new BadRequestException(NO_CLONED_REPO_MESSAGE);
    }
    return workspace;
  }

  private readManifest(root: string): unknown {
    const file = path.join(root, BOARD_CLONE_MANIFEST);
    try {
      if (!fs.existsSync(file)) return null;
      return JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown;
    } catch (err) {
      this.logger.warn(
        `Unreadable board manifest ${file}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }

  /**
   * Marks the board folder as used. The sweep evicts by the root's mtime,
   * and reading never changes it, so a board the AI reads every day would
   * otherwise look idle. Best-effort.
   */
  private touch(root: string): void {
    try {
      const now = new Date();
      fs.utimesSync(root, now, now);
    } catch {
      // ignore: a missed touch only makes the folder look older
    }
  }
}
