import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { ProjectsService } from './projects.service';
import { GitHubService } from '../github/github.service';
import type { ProjectRepository } from '../entities/project-repository.entity';
import { resolveWorkspaceRoot } from '../common/workspace-path';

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
  jobs: {
    role: string;
    repositoryId: string;
    status: CloneJobStatus;
    startTime: string | null;
    endTime: string | null;
    error: string | null;
  }[];
}

@Injectable()
export class CloneService {
  private readonly logger = new Logger(CloneService.name);
  private readonly sessions = new Map<string, CloneSession>();
  private readonly subscribers = new Map<string, Set<CloneSubscriber>>();

  constructor(
    private readonly projectsService: ProjectsService,
    private readonly githubService: GitHubService,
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

    const session: CloneSession = {
      projectId,
      status: 'running',
      jobs,
      startTime: new Date().toISOString(),
      endTime: null,
    };

    this.sessions.set(projectId, session);
    this.broadcast(projectId, { type: 'session-status', status: 'running' });

    const workspaceRoot = this.resolveWorkspaceRoot(projectId);

    if (fs.existsSync(workspaceRoot)) {
      fs.rmSync(workspaceRoot, { recursive: true, force: true });
    }
    fs.mkdirSync(workspaceRoot, { recursive: true });

    const promises = links.map((link, index) =>
      this.cloneRepository(projectId, link, workspaceRoot, jobs[index]),
    );

    try {
      await Promise.all(promises);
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
        this.generateAgentsMd(projectId, links, workspaceRoot);
      } catch (err) {
        this.logger.error(
          `Failed to generate AGENTS.md for project ${projectId}`,
          err,
        );
      }
    }

    this.writeSessionManifest(workspaceRoot, session);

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

    const token = this.githubService.decryptToken(
      link.repository.githubAccount.accessTokenEncrypted,
    );
    const repoUrl = new URL(link.repository.cloneUrl);
    const authedUrl = `https://${token}@${repoUrl.host}${repoUrl.pathname}`;

    const targetDir = path.join(workspaceRoot, link.role);
    const logPath = path.join(workspaceRoot, `${link.role}.log`);

    return new Promise((resolve, reject) => {
      const proc = spawn('git', ['clone', '--progress', authedUrl, targetDir], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });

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

  private writeSessionManifest(
    workspaceRoot: string,
    session: CloneSession,
  ): void {
    const manifest: SessionManifest = {
      projectId: session.projectId,
      status: session.status,
      startTime: session.startTime,
      endTime: session.endTime,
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
      md += `| ${roleLabel[link.role] ?? link.role} | [${repo.fullName}](${repo.htmlUrl}) | ./${link.role}/ | ${repo.language ?? '-'} | ${repo.defaultBranch ?? '-'} |\n`;
    }
    md += '\n';

    md += '## Getting Started\n\n';
    for (const link of links) {
      const repo = link.repository;
      md += `### ${roleLabel[link.role] ?? link.role} (./${link.role}/)\n\n`;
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
