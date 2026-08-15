import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { ProjectsService } from './projects.service';
import { GitService, stripCredentials } from '../git/git.service';
import type { ProjectRepository } from '../entities/project-repository.entity';
import {
  resolveWorkspaceBase,
  resolveWorkspaceRoot,
} from '../common/workspace-path';

export type CloneJobStatus = 'pending' | 'cloning' | 'cloned' | 'failed';
export type CloneSessionStatus =
  'running' | 'completed' | 'failed' | 'cancelled';

export interface CloneJob {
  role: string;
  repositoryId: string;
  status: CloneJobStatus;
  log: string[];
  startTime: string | null;
  endTime: string | null;
  error: string | null;
}

export interface CloneSession {
  projectId: string;
  status: CloneSessionStatus;
  jobs: CloneJob[];
  startTime: string;
  endTime: string | null;
  workspacePath: string;
}

type CloneSubscriber = (event: CloneEvent) => void;

export interface CloneLogEvent {
  type: 'log';
  role: string;
  line: string;
}

export interface JobStatusEvent {
  type: 'job-status';
  role: string;
  status: CloneJobStatus;
}

export interface SessionStatusEvent {
  type: 'session-status';
  status: CloneSessionStatus;
}

export interface DoneEvent {
  type: 'done';
  status: CloneSessionStatus;
}

export type CloneEvent =
  CloneLogEvent | JobStatusEvent | SessionStatusEvent | DoneEvent;

interface SessionManifest {
  projectId: string;
  status: CloneSessionStatus;
  startTime: string;
  endTime: string | null;
  workspacePath: string;
  jobs: {
    role: string;
    repositoryId: string;
    status: CloneJobStatus;
    startTime: string | null;
    endTime: string | null;
    error: string | null;
  }[];
}

function getCloneDir(workspaceRoot: string, role: string): string {
  if (role === 'backend') {
    return path.join(workspaceRoot, 'backend');
  }
  return workspaceRoot;
}

@Injectable()
export class CloneService {
  private readonly logger = new Logger(CloneService.name);
  private readonly sessions = new Map<string, CloneSession>();
  private readonly subscribers = new Map<string, Set<CloneSubscriber>>();

  constructor(
    private readonly projectsService: ProjectsService,
    private readonly gitService: GitService,
    private readonly configService: ConfigService,
  ) {}

  getSession(projectId: string): CloneSession | null {
    const mem = this.sessions.get(projectId);
    if (mem) return mem;
    return this.loadSessionFromDisk(projectId);
  }

  subscribe(projectId: string, callback: CloneSubscriber): () => void {
    let set = this.subscribers.get(projectId);
    if (!set) {
      set = new Set();
      this.subscribers.set(projectId, set);
    }
    set.add(callback);

    const session =
      this.sessions.get(projectId) ?? this.loadSessionFromDisk(projectId);
    if (session) {
      for (const job of session.jobs) {
        callback({ type: 'job-status', role: job.role, status: job.status });
        for (const line of job.log) {
          callback({ type: 'log', role: job.role, line });
        }
      }
      callback({ type: 'session-status', status: session.status });
    }

    return () => {
      set?.delete(callback);
      if (set?.size === 0) {
        this.subscribers.delete(projectId);
      }
    };
  }

  async startClone(projectId: string, userId: string): Promise<CloneSession> {
    const existing = this.sessions.get(projectId);
    if (existing && existing.status === 'running') {
      throw new ConflictException(
        'A clone operation is already in progress for this project.',
      );
    }

    const links = await this.projectsService.getRepositories(projectId, userId);
    if (links.length === 0) {
      throw new ConflictException(
        'No repositories are linked to this project.',
      );
    }

    const jobs: CloneJob[] = links.map((link) => ({
      role: link.role,
      repositoryId: link.repositoryId,
      status: 'pending',
      log: [],
      startTime: null,
      endTime: null,
      error: null,
    }));

    const workspacePath = this.resolveWorkspaceRoot(projectId);

    const session: CloneSession = {
      projectId,
      status: 'running',
      jobs,
      startTime: new Date().toISOString(),
      endTime: null,
      workspacePath,
    };

    this.sessions.set(projectId, session);
    this.broadcast(projectId, { type: 'session-status', status: 'running' });

    if (fs.existsSync(workspacePath)) {
      fs.rmSync(workspacePath, { recursive: true, force: true });
    }
    fs.mkdirSync(workspacePath, { recursive: true });

    // The disk is fixed-size and never shrinks, so make room before writing
    // rather than discovering it is full mid-clone.
    this.evictStaleWorkspaces(projectId);

    // Clone sequentially: non-backend first (single/frontend), then backend
    const primaryLinks = links.filter((l) => l.role !== 'backend');
    const backendLinks = links.filter((l) => l.role === 'backend');

    try {
      for (const link of primaryLinks) {
        const job = jobs.find((j) => j.role === link.role)!;
        await this.cloneRepository(projectId, link, workspacePath, job);
      }
      for (const link of backendLinks) {
        const job = jobs.find((j) => j.role === link.role)!;
        await this.cloneRepository(projectId, link, workspacePath, job);
      }
      const allCloned = jobs.every((j) => j.status === 'cloned');
      session.status = allCloned ? 'completed' : 'failed';
    } catch {
      if (session.status !== 'cancelled') {
        session.status = 'failed';
      }
    }

    session.endTime = new Date().toISOString();

    if (session.status === 'completed') {
      try {
        this.generateAgentsMd(projectId, links, workspacePath);
      } catch (err) {
        this.logger.error(
          `Failed to generate AGENTS.md for project ${projectId}`,
          err,
        );
      }
    }

    this.writeSessionManifest(workspacePath, session);

    this.sessions.set(projectId, session);
    this.broadcast(projectId, {
      type: 'session-status',
      status: session.status,
    });
    this.broadcast(projectId, { type: 'done', status: session.status });

    return session;
  }

  cancelClone(projectId: string): void {
    const session = this.sessions.get(projectId);
    if (!session || session.status !== 'running') {
      return;
    }
    session.status = 'cancelled';
    session.endTime = new Date().toISOString();
    this.sessions.set(projectId, session);
    this.broadcast(projectId, { type: 'session-status', status: 'cancelled' });
    this.broadcast(projectId, { type: 'done', status: 'cancelled' });
  }

  private async cloneRepository(
    projectId: string,
    link: ProjectRepository,
    workspaceRoot: string,
    job: CloneJob,
  ): Promise<void> {
    job.status = 'cloning';
    job.startTime = new Date().toISOString();
    this.broadcast(projectId, {
      type: 'job-status',
      role: job.role,
      status: 'cloning',
    });

    const session = this.sessions.get(projectId);
    if (session?.status === 'cancelled') return;

    const authedUrl = this.gitService.buildAuthenticatedCloneUrl(
      link.repository.gitAccount,
      link.repository.cloneUrl,
    );

    const targetDir = getCloneDir(workspaceRoot, link.role);
    const logPath = path.join(workspaceRoot, `${link.role}.log`);

    return new Promise((resolve, reject) => {
      const proc = spawn(
        'git',
        ['clone', ...this.cloneArgs(), authedUrl, targetDir],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );

      const appendLog = (line: string) => {
        try {
          fs.appendFileSync(logPath, line + '\n');
        } catch {
          // ignore write errors
        }
      };

      const handleData = (data: Buffer) => {
        const lines = data.toString().split('\n').filter(Boolean);
        for (const line of lines) {
          job.log.push(line);
          appendLog(line);
          this.broadcast(projectId, { type: 'log', role: job.role, line });
        }
      };

      proc.stdout?.on('data', handleData);
      proc.stderr?.on('data', handleData);

      proc.on('error', (err) => {
        job.status = 'failed';
        job.error = err.message;
        job.endTime = new Date().toISOString();
        appendLog(`ERROR: ${err.message}`);
        this.broadcast(projectId, {
          type: 'job-status',
          role: job.role,
          status: 'failed',
        });
        reject(err);
      });

      proc.on('close', (code) => {
        if (code === 0) {
          // git persists whatever URL it was handed as origin, so the token
          // would otherwise sit in .git/config for the life of the checkout.
          const cleaned = this.resetOrigin(
            targetDir,
            stripCredentials(link.repository.cloneUrl),
          );
          if (!cleaned) {
            appendLog(
              'WARNING: could not rewrite origin; it may still contain a token.',
            );
          }

          job.status = 'cloned';
          job.endTime = new Date().toISOString();
          this.broadcast(projectId, {
            type: 'job-status',
            role: job.role,
            status: 'cloned',
          });
          resolve();
        } else {
          job.status = 'failed';
          job.error = `git clone exited with code ${code}`;
          job.endTime = new Date().toISOString();
          appendLog(`ERROR: ${job.error}`);
          this.broadcast(projectId, {
            type: 'job-status',
            role: job.role,
            status: 'failed',
          });
          reject(new Error(job.error));
        }
      });
    });
  }

  /**
   * Arguments for `git clone`, minus the URL and target.
   *
   * Shallow by default. Agents read the working tree, and `checkoutTaskBranch`
   * pulls any branch it needs with its own `fetch --depth 1`, so history is
   * dead weight on a metered disk. Set CLONE_DEPTH=0 for a full clone if some
   * repository genuinely needs one.
   */
  private cloneArgs(): string[] {
    const depth = Number(this.configService.get<string>('CLONE_DEPTH', '1'));
    if (!Number.isFinite(depth) || depth <= 0) {
      return ['--progress'];
    }
    return ['--progress', '--depth', String(depth), '--single-branch'];
  }

  /**
   * Deletes workspaces that have gone cold, then keeps deleting the oldest
   * until the base directory fits its budget. `keepProjectId` is the clone
   * about to run, and is never a candidate.
   *
   * Best-effort throughout: failing to reclaim space must not fail the clone
   * that triggered the sweep.
   */
  private evictStaleWorkspaces(keepProjectId: string): void {
    const base = resolveWorkspaceBase(
      this.configService.get<string>('WORKSPACE_ROOT'),
    );
    const maxAgeDays = Number(
      this.configService.get<string>('WORKSPACE_RETENTION_DAYS', '14'),
    );
    const maxBytes =
      Number(this.configService.get<string>('WORKSPACE_MAX_GB', '8')) *
      1024 ** 3;

    let entries: { id: string; dir: string; mtimeMs: number; bytes: number }[];
    try {
      entries = fs
        .readdirSync(base, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name !== keepProjectId)
        .map((e) => {
          const dir = path.join(base, e.name);
          return {
            id: e.name,
            dir,
            mtimeMs: fs.statSync(dir).mtimeMs,
            bytes: this.dirSize(dir),
          };
        });
    } catch {
      return; // Base directory missing or unreadable — nothing to sweep.
    }

    const drop = (
      entry: { id: string; dir: string },
      reason: string,
    ): boolean => {
      if (this.sessions.get(entry.id)?.status === 'running') return false;
      try {
        fs.rmSync(entry.dir, { recursive: true, force: true });
        this.logger.log(`Evicted workspace ${entry.id} (${reason})`);
        return true;
      } catch (err) {
        this.logger.warn(
          `Could not evict workspace ${entry.id}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        return false;
      }
    };

    const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
    const live = entries.filter(
      (e) => !(e.mtimeMs < cutoff && drop(e, `idle > ${maxAgeDays}d`)),
    );

    // Oldest first, until the remainder fits.
    live.sort((a, b) => a.mtimeMs - b.mtimeMs);
    let total = live.reduce((sum, e) => sum + e.bytes, 0);
    for (const entry of live) {
      if (total <= maxBytes) break;
      if (drop(entry, 'over the disk budget')) total -= entry.bytes;
    }
  }

  /** Size of a directory in bytes. Returns 0 if it cannot be measured. */
  private dirSize(dir: string): number {
    const result = spawnSync('du', ['-sb', dir], { encoding: 'utf8' });
    if (result.status !== 0) return 0;
    return Number(String(result.stdout).split('\t')[0]) || 0;
  }

  /** Points origin at a credential-free URL. Returns false if git refused. */
  private resetOrigin(repoDir: string, cleanUrl: string): boolean {
    const result = spawnSync(
      'git',
      ['-C', repoDir, 'remote', 'set-url', 'origin', cleanUrl],
      { stdio: 'ignore' },
    );
    if (result.status !== 0) {
      this.logger.warn(`Could not rewrite origin in ${repoDir}`);
      return false;
    }
    return true;
  }

  private writeSessionManifest(
    workspaceRoot: string,
    session: CloneSession,
  ): void {
    const manifest: SessionManifest = {
      projectId: session.projectId,
      status: session.status,
      startTime: session.startTime,
      endTime: session.endTime,
      workspacePath: session.workspacePath,
      jobs: session.jobs.map((job) => ({
        role: job.role,
        repositoryId: job.repositoryId,
        status: job.status,
        startTime: job.startTime,
        endTime: job.endTime,
        error: job.error,
      })),
    };

    try {
      fs.writeFileSync(
        path.join(workspaceRoot, '.clone-session.json'),
        JSON.stringify(manifest, null, 2),
      );
    } catch {
      // ignore write errors
    }
  }

  private loadSessionFromDisk(projectId: string): CloneSession | null {
    const workspaceRoot = this.resolveWorkspaceRoot(projectId);
    const manifestPath = path.join(workspaceRoot, '.clone-session.json');

    if (!fs.existsSync(manifestPath)) {
      return null;
    }

    try {
      const raw = fs.readFileSync(manifestPath, 'utf-8');
      const manifest: SessionManifest = JSON.parse(raw);

      const jobs: CloneJob[] = manifest.jobs.map((j) => {
        const logPath = path.join(workspaceRoot, `${j.role}.log`);
        let log: string[] = [];
        if (fs.existsSync(logPath)) {
          try {
            log = fs
              .readFileSync(logPath, 'utf-8')
              .split('\n')
              .filter((l) => l.length > 0);
          } catch {
            // ignore read errors
          }
        }
        return {
          role: j.role,
          repositoryId: j.repositoryId,
          status: j.status,
          log,
          startTime: j.startTime,
          endTime: j.endTime,
          error: j.error,
        };
      });

      return {
        projectId: manifest.projectId,
        status: manifest.status,
        jobs,
        startTime: manifest.startTime,
        endTime: manifest.endTime,
        workspacePath: manifest.workspacePath ?? workspaceRoot,
      };
    } catch (err) {
      this.logger.warn(
        `Failed to load clone session from disk for project ${projectId}`,
        err,
      );
      return null;
    }
  }

  private generateAgentsMd(
    projectId: string,
    links: ProjectRepository[],
    workspaceRoot: string,
  ): void {
    const project = links[0]?.project;
    const mode =
      project?.repositoryMode ?? (links.length === 1 ? 'single' : 'dual');

    const roleLabel: Record<string, string> = {
      single: 'Repository',
      frontend: 'Frontend',
      backend: 'Backend',
    };

    const localPath = (role: string): string => {
      if (role === 'backend') return './backend/';
      return './';
    };

    let md = '';
    md += `# ${project?.name ?? 'Project'}\n\n`;
    if (project?.description) {
      md += `> ${project.description}\n`;
    }
    md += `> Repository mode: ${mode}\n`;
    md += `> Generated: ${new Date().toISOString()}\n\n`;

    md += '## Project Structure\n\n';
    md += '| Role | Repository | Local Path | Language | Default Branch |\n';
    md += '|------|-----------|------------|----------|----------------|\n';
    for (const link of links) {
      const repo = link.repository;
      md += `| ${roleLabel[link.role] ?? link.role} | [${repo.fullName}](${repo.htmlUrl}) | ${localPath(link.role)} | ${repo.language ?? '-'} | ${repo.defaultBranch ?? '-'} |\n`;
    }
    md += '\n';

    md += '## Getting Started\n\n';
    for (const link of links) {
      const repo = link.repository;
      md += `### ${roleLabel[link.role] ?? link.role} (${localPath(link.role)})\n\n`;
      md += `- **Remote:** ${repo.htmlUrl}\n`;
      if (repo.description) {
        md += `- **Description:** ${repo.description}\n`;
      }
      if (repo.language) {
        md += `- **Language:** ${repo.language}\n`;
      }
      md += `\n`;
    }

    fs.writeFileSync(path.join(workspaceRoot, 'AGENTS.md'), md);
  }

  private resolveWorkspaceRoot(projectId: string): string {
    return resolveWorkspaceRoot(
      this.configService.get<string>('WORKSPACE_ROOT'),
      projectId,
    );
  }

  private broadcast(projectId: string, event: CloneEvent): void {
    const subs = this.subscribers.get(projectId);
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
