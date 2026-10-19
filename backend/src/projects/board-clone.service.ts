import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type { ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { Repository } from 'typeorm';
import { KanbanBoard } from '../entities/kanban-board.entity';
import { BoardRepository } from '../entities/board-repository.entity';
import { GitService, stripCredentials } from '../git/git.service';
import {
  isSafePathSegment,
  isStrictlyInside,
  resolveBoardWorkspaceRoot,
  resolveBoardsBase,
} from '../common/workspace-path';
import {
  BOARD_AGENTS_MD,
  BOARD_CLONE_LOG_DIR,
  BOARD_CLONE_MANIFEST,
  assignBoardRepoFolders,
  resolveBoardRepoDir,
} from '../common/board-repo-folders';
import {
  currentBranch,
  gitCloneArgs,
  resetOrigin,
  runGitClone,
} from './clone-process';
import { WorkspaceSweeper, workspaceKey } from './workspace-sweeper';
import type { CloneJobStatus, CloneSessionStatus } from './clone.service';
import type { BoardWorkspaces } from './board-workspaces';

// Defined beside the folder rules so readers need not import this service.
export { BOARD_CLONE_MANIFEST, BOARD_CLONE_LOG_DIR };

export interface BoardCloneRepo {
  repositoryId: string;
  fullName: string;
  folder: string;
  status: CloneJobStatus;
  error: string | null;
  /** The branch checked out after a successful clone. */
  branch: string | null;
  startTime: string | null;
  endTime: string | null;
  log: string[];
}

export interface BoardCloneSession {
  boardId: string;
  projectId: string;
  status: CloneSessionStatus;
  repos: BoardCloneRepo[];
  startTime: string;
  endTime: string | null;
  workspacePath: string;
}

/** What the status endpoint returns. Log lines come over the stream only. */
export interface BoardCloneStatusView {
  boardId: string;
  /** `none` when this board has never been cloned (or its clone was deleted). */
  status: CloneSessionStatus | 'none';
  /** True when at least one repository folder with a `.git` is on disk. */
  existsOnDisk: boolean;
  startTime: string | null;
  endTime: string | null;
  repos: Omit<BoardCloneRepo, 'log' | 'startTime' | 'endTime'>[];
}

export interface BoardCloneLogEvent {
  type: 'log';
  folder: string;
  line: string;
}

export interface BoardRepoStatusEvent {
  type: 'repo-status';
  folder: string;
  repositoryId: string;
  status: CloneJobStatus;
  error: string | null;
}

export interface BoardSessionStatusEvent {
  type: 'session-status';
  status: CloneSessionStatus;
}

export interface BoardDoneEvent {
  type: 'done';
  status: CloneSessionStatus;
}

export type BoardCloneEvent =
  | BoardCloneLogEvent
  | BoardRepoStatusEvent
  | BoardSessionStatusEvent
  | BoardDoneEvent;

type Subscriber = (event: BoardCloneEvent) => void;

interface ActiveRun {
  session: BoardCloneSession;
  child: ChildProcess | null;
  done: Promise<void>;
}

interface BoardManifest {
  boardId: string;
  projectId: string;
  status: CloneSessionStatus;
  startTime: string;
  endTime: string | null;
  workspacePath: string;
  repos: Omit<BoardCloneRepo, 'log'>[];
}

/** A link loaded with its `repository` relation (never its git account). */
type LinkWithRepo = BoardRepository;

/**
 * Clones every repository linked to a board into its own folder under
 * `<base>/boards/<boardId>/`. Separate from the project clone, which the AI
 * features still read until they move to board workspaces.
 *
 * Access control is the caller's job (owner for start/cancel, member for
 * status); this service only checks that a board belongs to a project.
 */
@Injectable()
export class BoardCloneService implements BoardWorkspaces {
  private readonly logger = new Logger(BoardCloneService.name);
  /** The latest session per board, finished or not. */
  private readonly sessions = new Map<string, BoardCloneSession>();
  /** The run currently (or last) executing per board. */
  private readonly runs = new Map<string, ActiveRun>();
  /** Serialises start / cancel / delete per board. */
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly subscribers = new Map<string, Set<Subscriber>>();
  /** Told whenever a board's folder is about to change or just changed. */
  private readonly changeListeners = new Set<(boardId: string) => void>();

  constructor(
    @InjectRepository(KanbanBoard)
    private readonly boardRepo: Repository<KanbanBoard>,
    @InjectRepository(BoardRepository)
    private readonly boardLinkRepo: Repository<BoardRepository>,
    private readonly gitService: GitService,
    private readonly configService: ConfigService,
    private readonly sweeper: WorkspaceSweeper,
  ) {
    this.sweeper.registerBusyCheck(
      (kind, id) => kind === 'board' && this.isRunning(id),
    );
    // A sweep (from any clone, project or board) that deletes a board folder
    // is a workspace change like any other: cached agents must forget it.
    this.sweeper.onEvict((kind, id) => {
      if (kind === 'board') this.notifyChange(id);
    });
  }

  // ------------------------------------------------------------- Lookups

  /** The board, or 404 when it does not belong to `projectId`. */
  async findBoardInProject(
    projectId: string,
    boardId: string,
  ): Promise<KanbanBoard> {
    const board = await this.boardRepo.findOne({
      where: { id: boardId, projectId },
    });
    if (!board) throw new NotFoundException('Board not found');
    return board;
  }

  async boardIdsForProject(projectId: string): Promise<string[]> {
    const boards = await this.boardRepo.find({
      select: { id: true },
      where: { projectId },
    });
    return boards.map((b) => b.id);
  }

  workspaceRoot(boardId: string): string {
    return resolveBoardWorkspaceRoot(
      this.configService.get<string>('WORKSPACE_ROOT'),
      boardId,
    );
  }

  isRunning(boardId: string): boolean {
    return this.sessions.get(boardId)?.status === 'running';
  }

  onWorkspaceChange(listener: (boardId: string) => void): () => void {
    this.changeListeners.add(listener);
    return () => {
      this.changeListeners.delete(listener);
    };
  }

  private notifyChange(boardId: string): void {
    for (const listener of this.changeListeners) {
      try {
        listener(boardId);
      } catch (err) {
        this.logger.warn(
          `A workspace change listener failed for board ${boardId}`,
          err,
        );
      }
    }
  }

  // -------------------------------------------------------------- Status

  getStatus(boardId: string): BoardCloneStatusView {
    const session = this.getSession(boardId);
    const root = this.workspaceRoot(boardId);
    const repos = session?.repos ?? [];
    const existsOnDisk = repos.some((repo) => {
      try {
        return fs.existsSync(
          path.join(resolveBoardRepoDir(root, repo.folder), '.git'),
        );
      } catch {
        return false;
      }
    });
    return {
      boardId,
      status: session?.status ?? 'none',
      existsOnDisk,
      startTime: session?.startTime ?? null,
      endTime: session?.endTime ?? null,
      repos: repos.map((repo) => ({
        repositoryId: repo.repositoryId,
        fullName: repo.fullName,
        folder: repo.folder,
        status: repo.status,
        error: repo.error,
        branch: repo.branch,
      })),
    };
  }

  private getSession(boardId: string): BoardCloneSession | null {
    return this.sessions.get(boardId) ?? this.loadSessionFromDisk(boardId);
  }

  subscribe(boardId: string, callback: Subscriber): () => void {
    let set = this.subscribers.get(boardId);
    if (!set) {
      set = new Set();
      this.subscribers.set(boardId, set);
    }
    set.add(callback);

    const session = this.getSession(boardId);
    if (session) {
      for (const repo of session.repos) {
        callback({
          type: 'repo-status',
          folder: repo.folder,
          repositoryId: repo.repositoryId,
          status: repo.status,
          error: repo.error,
        });
        for (const line of repo.log) {
          callback({ type: 'log', folder: repo.folder, line });
        }
      }
      callback({ type: 'session-status', status: session.status });
      if (session.status !== 'running') {
        callback({ type: 'done', status: session.status });
      }
    }

    return () => {
      set?.delete(callback);
      if (set?.size === 0) this.subscribers.delete(boardId);
    };
  }

  // ----------------------------------------------------------- Lifecycle

  /**
   * Starts a fresh clone of every repository linked to the board: cancels
   * any clone already running for it, wipes `<base>/boards/<boardId>`, then
   * clones in `position` order. Returns as soon as the run has started; the
   * stream and status endpoint report progress.
   *
   * 400 when the board links no repositories.
   */
  startClone(
    projectId: string,
    boardId: string,
  ): Promise<BoardCloneStatusView> {
    return this.serialize(boardId, async () => {
      await this.stopRun(boardId);

      const links = await this.loadLinks(boardId);
      if (links.length === 0) {
        throw new BadRequestException(
          'No repositories are linked to this board.',
        );
      }

      const folders = assignBoardRepoFolders(
        links.map((link) => ({
          id: link.repositoryId,
          name: link.repository.name,
          fullName: link.repository.fullName,
        })),
      );

      const session: BoardCloneSession = {
        boardId,
        projectId,
        status: 'running',
        repos: links.map((link) => ({
          repositoryId: link.repositoryId,
          fullName: link.repository.fullName,
          folder: folders.get(link.repositoryId)!,
          status: 'pending',
          error: null,
          branch: null,
          startTime: null,
          endTime: null,
          log: [],
        })),
        startTime: new Date().toISOString(),
        endTime: null,
        workspacePath: this.workspaceRoot(boardId),
      };

      this.sessions.set(boardId, session);
      const run: ActiveRun = { session, child: null, done: Promise.resolve() };
      this.runs.set(boardId, run);
      // The folder is about to be wiped: anything that cached what it held
      // (the chat agents' prompts) must forget it.
      this.notifyChange(boardId);
      this.broadcast(session, { type: 'session-status', status: 'running' });
      run.done = this.execute(run, links).catch((err) => {
        this.logger.error(`Board clone ${boardId} crashed`, err);
      });

      return this.getStatus(boardId);
    });
  }

  /** Cancels a running clone. Resolves once its git process has exited. */
  cancelClone(boardId: string): Promise<{ cancelled: boolean }> {
    return this.serialize(boardId, async () => ({
      cancelled: await this.stopRun(boardId),
    }));
  }

  /**
   * Cancels any clone and deletes `<base>/boards/<boardId>`. For board and
   * project deletion, and for a board whose last repository was unlinked.
   * Never throws: a folder that will not go away is logged and left for the
   * sweep.
   */
  removeBoardWorkspace(boardId: string): Promise<void> {
    return this.serialize(boardId, async () => {
      try {
        await this.stopRun(boardId);
      } catch (err) {
        this.logger.warn(`Could not stop the clone for board ${boardId}`, err);
      }
      this.sessions.delete(boardId);
      this.runs.delete(boardId);
      try {
        const root = this.workspaceRoot(boardId);
        this.assertInsideBoardsBase(root);
        fs.rmSync(root, { recursive: true, force: true });
      } catch (err) {
        this.logger.warn(
          `Could not delete the workspace for board ${boardId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
      this.notifyChange(boardId);
    }).catch((err) => {
      this.logger.warn(`Removing board workspace ${boardId} failed`, err);
    });
  }

  /** `removeBoardWorkspace` for each board, never throwing. */
  async removeBoardWorkspaces(boardIds: string[]): Promise<void> {
    await Promise.all(boardIds.map((id) => this.removeBoardWorkspace(id)));
  }

  // ------------------------------------------------------------ Internals

  private serialize<T>(boardId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(boardId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tail = next.catch(() => undefined);
    this.queues.set(boardId, tail);
    void tail.then(() => {
      if (this.queues.get(boardId) === tail) this.queues.delete(boardId);
    });
    return next;
  }

  /**
   * Cancels the board's run if it is still going and waits for it to wind
   * down, so nothing is still writing into the folder afterwards. Returns
   * whether there was a running clone to cancel.
   */
  private async stopRun(boardId: string): Promise<boolean> {
    const run = this.runs.get(boardId);
    if (!run) return false;
    let cancelled = false;
    if (run.session.status === 'running') {
      cancelled = true;
      run.session.status = 'cancelled';
      run.session.endTime = new Date().toISOString();
      run.child?.kill('SIGTERM');
      this.broadcast(run.session, {
        type: 'session-status',
        status: 'cancelled',
      });
    }
    await run.done;
    return cancelled;
  }

  private loadLinks(boardId: string): Promise<LinkWithRepo[]> {
    // `repository` only; the credential is fetched per clone by GitService.
    return this.boardLinkRepo.find({
      where: { boardId },
      relations: { repository: true },
      order: { position: 'ASC', createdAt: 'ASC' },
    });
  }

  private assertInsideBoardsBase(dir: string): void {
    const boardsBase = resolveBoardsBase(
      this.configService.get<string>('WORKSPACE_ROOT'),
    );
    if (
      !isStrictlyInside(boardsBase, dir) ||
      path.dirname(path.resolve(dir)) !== path.resolve(boardsBase)
    ) {
      throw new Error(`Refusing to touch ${dir}: not a board workspace`);
    }
  }

  private async execute(run: ActiveRun, links: LinkWithRepo[]): Promise<void> {
    const { session } = run;
    const root = session.workspacePath;

    try {
      this.assertInsideBoardsBase(root);
      fs.rmSync(root, { recursive: true, force: true });
      fs.mkdirSync(path.join(root, BOARD_CLONE_LOG_DIR), { recursive: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Could not prepare ${root}: ${message}`);
      for (const repo of session.repos) {
        repo.status = 'failed';
        repo.error = message;
      }
      if (session.status === 'running') session.status = 'failed';
      await this.finish(session, links);
      return;
    }

    // The disk is fixed-size and never shrinks, so make room before writing
    // rather than discovering it is full mid-clone.
    // Board clones may still only evict other board clones. Chat, task
    // drafts, comment replies and question resolution read board folders
    // now, but feature documentation and the project context docs (Learn /
    // Discover features) still read the project workspace until they move to
    // boards; a board clone must not take that away from them.
    this.sweeper.sweep(workspaceKey('board', session.boardId), {
      evictKinds: ['board'],
    });

    for (let i = 0; i < links.length; i++) {
      if (session.status !== 'running') break;
      await this.cloneOne(run, links[i], session.repos[i]);
    }

    if (session.status === 'running') {
      session.status = session.repos.every((r) => r.status === 'cloned')
        ? 'completed'
        : 'failed';
    }
    await this.finish(session, links);
  }

  private async finish(
    session: BoardCloneSession,
    links: LinkWithRepo[],
  ): Promise<void> {
    session.endTime = session.endTime ?? new Date().toISOString();

    // Written whenever something usable landed, so one bad repository does
    // not leave the rest of the board undocumented.
    if (
      session.status !== 'cancelled' &&
      session.repos.some((r) => r.status === 'cloned')
    ) {
      try {
        await this.generateAgentsMd(session, links);
      } catch (err) {
        this.logger.error(
          `Failed to generate AGENTS.md for board ${session.boardId}`,
          err,
        );
      }
    }

    this.writeManifest(session);
    // Only the board's current run: a superseded one already told them.
    if (this.sessions.get(session.boardId) === session) {
      this.notifyChange(session.boardId);
    }
    this.broadcast(session, { type: 'session-status', status: session.status });
    this.broadcast(session, { type: 'done', status: session.status });
  }

  private async cloneOne(
    run: ActiveRun,
    link: LinkWithRepo,
    repo: BoardCloneRepo,
  ): Promise<void> {
    const { session } = run;
    const root = session.workspacePath;
    const logPath = path.join(root, BOARD_CLONE_LOG_DIR, `${repo.folder}.log`);
    const appendLog = (line: string) => {
      try {
        fs.appendFileSync(logPath, line + '\n');
      } catch {
        // ignore write errors
      }
    };
    const setStatus = (status: CloneJobStatus, error: string | null = null) => {
      repo.status = status;
      repo.error = error;
      if (status === 'cloning') repo.startTime = new Date().toISOString();
      if (status === 'cloned' || status === 'failed') {
        repo.endTime = new Date().toISOString();
      }
      if (error) appendLog(`ERROR: ${error}`);
      this.broadcast(session, {
        type: 'repo-status',
        folder: repo.folder,
        repositoryId: repo.repositoryId,
        status,
        error,
      });
    };

    setStatus('cloning');

    let targetDir: string;
    let authedUrl: string | null;
    try {
      targetDir = resolveBoardRepoDir(root, repo.folder);
      // The credential of the git account that owns this repository row.
      authedUrl = await this.gitService.authenticatedUrlForRepository(
        link.repositoryId,
      );
    } catch (err) {
      setStatus('failed', err instanceof Error ? err.message : String(err));
      return;
    }
    if (!authedUrl) {
      setStatus(
        'failed',
        'Repository has no clone URL, or its git account is gone.',
      );
      return;
    }
    if (session.status !== 'running') {
      setStatus('failed', 'Cancelled');
      return;
    }

    const { result, child } = runGitClone(
      [...gitCloneArgs(this.configService), authedUrl, targetDir],
      (line) => {
        repo.log.push(line);
        appendLog(line);
        this.broadcast(session, { type: 'log', folder: repo.folder, line });
      },
    );
    run.child = child;

    let code: number | null;
    try {
      code = await result;
    } catch (err) {
      run.child = null;
      setStatus('failed', err instanceof Error ? err.message : String(err));
      return;
    }
    run.child = null;

    // Re-read: `stopRun` may have flipped it while git was running.
    if ((session.status as CloneSessionStatus) === 'cancelled') {
      setStatus('failed', 'Cancelled');
      return;
    }
    if (code !== 0) {
      setStatus('failed', `git clone exited with code ${code}`);
      return;
    }

    // git persists whatever URL it was handed as origin, so the token would
    // otherwise sit in .git/config for the life of the checkout.
    if (!resetOrigin(targetDir, stripCredentials(link.repository.cloneUrl))) {
      this.logger.warn(`Could not rewrite origin in ${targetDir}`);
      appendLog(
        'WARNING: could not rewrite origin; it may still contain a token.',
      );
    }
    repo.branch =
      currentBranch(targetDir) ?? link.repository.defaultBranch ?? null;
    setStatus('cloned');
  }

  private writeManifest(session: BoardCloneSession): void {
    const manifest: BoardManifest = {
      boardId: session.boardId,
      projectId: session.projectId,
      status: session.status,
      startTime: session.startTime,
      endTime: session.endTime,
      workspacePath: session.workspacePath,
      repos: session.repos.map((repo) => ({
        repositoryId: repo.repositoryId,
        fullName: repo.fullName,
        folder: repo.folder,
        status: repo.status,
        error: repo.error,
        branch: repo.branch,
        startTime: repo.startTime,
        endTime: repo.endTime,
      })),
    };
    try {
      if (!fs.existsSync(session.workspacePath)) return;
      fs.writeFileSync(
        path.join(session.workspacePath, BOARD_CLONE_MANIFEST),
        JSON.stringify(manifest, null, 2),
      );
    } catch {
      // ignore write errors
    }
  }

  private loadSessionFromDisk(boardId: string): BoardCloneSession | null {
    let root: string;
    try {
      root = this.workspaceRoot(boardId);
    } catch {
      return null;
    }
    const manifestPath = path.join(root, BOARD_CLONE_MANIFEST);
    if (!fs.existsSync(manifestPath)) return null;

    try {
      const manifest = JSON.parse(
        fs.readFileSync(manifestPath, 'utf-8'),
      ) as BoardManifest;
      const repos: BoardCloneRepo[] = (manifest.repos ?? [])
        .filter((r) => isSafePathSegment(r.folder) && !r.folder.startsWith('.'))
        .map((r) => {
          let log: string[] = [];
          try {
            log = fs
              .readFileSync(
                path.join(root, BOARD_CLONE_LOG_DIR, `${r.folder}.log`),
                'utf-8',
              )
              .split('\n')
              .filter((l) => l.length > 0);
          } catch {
            // missing or unreadable log
          }
          return { ...r, log };
        });
      return {
        boardId,
        projectId: manifest.projectId,
        // A process that died mid-clone left `running` behind; nothing is.
        status: manifest.status === 'running' ? 'failed' : manifest.status,
        repos,
        startTime: manifest.startTime,
        endTime: manifest.endTime,
        workspacePath: root,
      };
    } catch (err) {
      this.logger.warn(
        `Failed to load clone session from disk for board ${boardId}`,
        err,
      );
      return null;
    }
  }

  /**
   * Mirrors the project clone's AGENTS.md, one row per repository folder.
   *
   * The only writer of a board root's AGENTS.md: `AiService.saveFile` and
   * the write tool refuse that path, and `AiService.upsertAgentsMdReference`
   * only ever touches the legacy project folder.
   */
  private async generateAgentsMd(
    session: BoardCloneSession,
    links: LinkWithRepo[],
  ): Promise<void> {
    const board = await this.boardRepo.findOne({
      where: { id: session.boardId },
      relations: { project: true },
    });
    const cloned = new Map(
      session.repos
        .filter((r) => r.status === 'cloned')
        .map((r) => [r.repositoryId, r]),
    );
    const rows = links.filter((link) => cloned.has(link.repositoryId));

    let md = '';
    md += `# ${board?.project?.name ?? 'Project'} — ${board?.name ?? 'Board'}\n\n`;
    if (board?.description) {
      md += `> ${board.description}\n`;
    } else if (board?.project?.description) {
      md += `> ${board.project.description}\n`;
    }
    md += `> Board workspace: ${rows.length} ${rows.length === 1 ? 'repository' : 'repositories'}\n`;
    md += `> Generated: ${new Date().toISOString()}\n\n`;

    md += '## Project Structure\n\n';
    md += '| Repository | Local Path | Language | Branch |\n';
    md += '|-----------|------------|----------|--------|\n';
    for (const link of rows) {
      const repo = link.repository;
      const state = cloned.get(link.repositoryId)!;
      md += `| [${repo.fullName}](${repo.htmlUrl}) | ./${state.folder}/ | ${repo.language ?? '-'} | ${state.branch ?? repo.defaultBranch ?? '-'} |\n`;
    }
    md += '\n';

    md += '## Getting Started\n\n';
    for (const link of rows) {
      const repo = link.repository;
      const state = cloned.get(link.repositoryId)!;
      md += `### ${repo.fullName} (./${state.folder}/)\n\n`;
      md += `- **Remote:** ${repo.htmlUrl}\n`;
      if (repo.description) {
        md += `- **Description:** ${repo.description}\n`;
      }
      if (repo.language) {
        md += `- **Language:** ${repo.language}\n`;
      }
      md += `\n`;
    }

    // Skip if the run was superseded and the folder wiped meanwhile.
    if (this.sessions.get(session.boardId) !== session) return;
    if (!fs.existsSync(session.workspacePath)) return;
    fs.writeFileSync(path.join(session.workspacePath, BOARD_AGENTS_MD), md);
  }

  /** Only the board's current session talks to subscribers. */
  private broadcast(session: BoardCloneSession, event: BoardCloneEvent): void {
    if (this.sessions.get(session.boardId) !== session) return;
    const subs = this.subscribers.get(session.boardId);
    if (!subs) return;
    for (const cb of subs) {
      try {
        cb(event);
      } catch {
        // ignore subscriber errors
      }
    }
  }
}
