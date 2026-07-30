import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WorkspaceLink } from '../../entities/workspace-link.entity';
import { ProjectMember } from '../../entities/project-member.entity';
import { Project } from '../../entities/project.entity';
import { KanbanBoard } from '../../entities/kanban-board.entity';

export interface ProjectChoice {
  id: string;
  name: string;
  description: string | null;
  boardCount: number;
  updatedAt: Date;
  /** True for the single best match, if there is one worth defaulting to. */
  suggested: boolean;
  /** Why it was suggested, so the client can say so instead of guessing. */
  suggestedReason?: 'git-remote' | 'directory-name' | 'only-project';
}

/**
 * Compares a directory name to a project name loosely enough that "Parlon API"
 * matches `parlon-api`, `parlon_api`, and `parlonapi`, but not `parlon-web`.
 */
export function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * Slugs from a path or remote worth comparing against a project name, most
 * specific first: `github.com/parlon/api` and `~/parlon/api` both yield
 * `parlonapi` then `api`, so "Parlon API" is found while a bare `api` — which
 * rarely names a project on its own — is only a fallback.
 */
export function nameCandidates(source: string | null | undefined): string[] {
  if (!source) return [];
  const segments = source.split(/[\\/]/).filter(Boolean);
  if (segments.length === 0) return [];

  const last = segments[segments.length - 1];
  const candidates = [last];
  if (segments.length > 1) {
    candidates.unshift(`${segments[segments.length - 2]}${last}`);
  }
  return candidates.map(slug).filter(Boolean);
}

/**
 * Trailing separators are the only difference we refuse to treat as
 * significant: `/home/jun/api` and `/home/jun/api/` are one workspace. Case is
 * preserved — it matters on Linux, and normalising it would merge directories
 * that genuinely differ.
 */
export function normalizeWorkspacePath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withoutTrailing = trimmed.replace(/[\\/]+$/, '');
  return withoutTrailing || trimmed.slice(0, 1);
}

/**
 * Reduces the ways of writing one remote to a single key:
 * `git@github.com:owner/repo.git`, `https://github.com/owner/repo.git` and
 * `https://user@github.com/owner/repo` all become `github.com/owner/repo`.
 */
export function normalizeGitRemote(
  raw: string | null | undefined,
): string | null {
  const value = raw?.trim();
  if (!value) return null;

  let rest = value
    .replace(/^[a-z+]+:\/\//i, '')
    .replace(/^git@/i, '')
    .replace(/^ssh:\/\//i, '');

  // Strip any userinfo left over from an https://user:token@host form.
  rest = rest.replace(/^[^@/]*@/, '');
  // scp-style `host:owner/repo` — but leave `host:1234/owner/repo` alone.
  rest = rest.replace(/^([^/:]+):(?!\d+\/)/, '$1/');
  rest = rest.replace(/\.git$/i, '').replace(/\/+$/, '');

  return rest.toLowerCase() || null;
}

/** The last path segment, used to suggest a project by directory name. */
export function workspaceBasename(workspacePath: string): string {
  const parts = normalizeWorkspacePath(workspacePath).split(/[\\/]/);
  return parts[parts.length - 1] ?? '';
}

@Injectable()
export class WorkspaceLinksService {
  constructor(
    @InjectRepository(WorkspaceLink)
    private readonly linkRepo: Repository<WorkspaceLink>,
    @InjectRepository(ProjectMember)
    private readonly memberRepo: Repository<ProjectMember>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(KanbanBoard)
    private readonly boardRepo: Repository<KanbanBoard>,
  ) {}

  /**
   * The projects this user can pick from, most recently updated first, with one
   * marked as suggested when the workspace clearly points at it.
   *
   * Suggesting the right project turns setup from a choice into a confirmation.
   * Getting it wrong is worse than not guessing, so the git remote — which is
   * unambiguous — outranks the directory name, and an ambiguous name suggests
   * nothing at all.
   */
  async listProjectsFor(
    userId: string,
    hints: { workspacePath?: string | null; gitRemote?: string | null } = {},
  ): Promise<ProjectChoice[]> {
    const projects = await this.projectRepo
      .createQueryBuilder('project')
      .innerJoin(
        ProjectMember,
        'member',
        'member."projectId" = project.id AND member."userId" = :userId',
        { userId },
      )
      .orderBy('project.updatedAt', 'DESC')
      .getMany();

    if (projects.length === 0) return [];

    const boardCounts = await this.countBoards(projects.map((p) => p.id));

    const choices: ProjectChoice[] = projects.map((project) => ({
      id: project.id,
      name: project.name,
      description: project.description ?? null,
      boardCount: boardCounts.get(project.id) ?? 0,
      updatedAt: project.updatedAt,
      suggested: false,
    }));

    const suggestion = await this.pickSuggestion(userId, choices, hints);
    if (suggestion) {
      suggestion.choice.suggested = true;
      suggestion.choice.suggestedReason = suggestion.reason;
    }

    return choices;
  }

  private async pickSuggestion(
    userId: string,
    choices: ProjectChoice[],
    hints: { workspacePath?: string | null; gitRemote?: string | null },
  ): Promise<{ choice: ProjectChoice; reason: ProjectChoice['suggestedReason'] } | null> {
    const remote = normalizeGitRemote(hints.gitRemote);

    // 1. Another workspace with the same remote is already linked. This is the
    //    only signal that is evidence rather than inference.
    if (remote) {
      const sameRemote = await this.linkRepo.find({
        where: { userId, gitRemote: remote },
      });
      const match = choices.find((c) => sameRemote.some((l) => l.projectId === c.id));
      if (match) return { choice: match, reason: 'git-remote' };
    }

    // 2. A name match. `github.com/parlon/api` and `~/parlon/api` should both
    //    find "Parlon API", so try the last segment and the last two joined —
    //    a bare `api` rarely names a project, `parlon/api` usually does.
    const remoteMatch = this.matchByName(choices, nameCandidates(remote));
    if (remoteMatch) return { choice: remoteMatch, reason: 'git-remote' };

    const pathMatch = this.matchByName(
      choices,
      nameCandidates(
        hints.workspacePath ? normalizeWorkspacePath(hints.workspacePath) : null,
      ),
    );
    if (pathMatch) return { choice: pathMatch, reason: 'directory-name' };

    // 3. There's only one project, so there's nothing to get wrong.
    if (choices.length === 1) return { choice: choices[0], reason: 'only-project' };

    return null;
  }

  /**
   * A candidate only wins if it matches exactly one project. Suggesting the
   * wrong project is worse than suggesting none — the user stops reading and
   * says yes.
   */
  private matchByName(
    choices: ProjectChoice[],
    candidates: string[],
  ): ProjectChoice | null {
    for (const candidate of candidates) {
      const matches = choices.filter((c) => slug(c.name) === candidate);
      if (matches.length === 1) return matches[0];
    }
    return null;
  }

  private async countBoards(projectIds: string[]): Promise<Map<string, number>> {
    const rows = await this.boardRepo
      .createQueryBuilder('board')
      .select('board."projectId"', 'projectId')
      .addSelect('COUNT(*)', 'count')
      .where('board."projectId" IN (:...projectIds)', { projectIds })
      .groupBy('board."projectId"')
      .getRawMany<{ projectId: string; count: string }>();

    return new Map(rows.map((row) => [row.projectId, Number(row.count)]));
  }

  /**
   * What this directory resolves to for this user.
   *
   * Returns null rather than throwing when nothing matches: an unlinked (or
   * moved, or renamed) directory is an ordinary state that the client should
   * handle by offering setup, not an error.
   */
  async resolve(
    userId: string,
    workspacePath: string,
  ): Promise<{ link: WorkspaceLink; project: Project } | null> {
    const path = normalizeWorkspacePath(workspacePath);
    if (!path) return null;

    const link = await this.linkRepo.findOne({
      where: { userId, workspacePath: path },
    });
    if (!link) return null;

    const project = await this.projectRepo.findOne({
      where: { id: link.projectId },
    });
    // The project was deleted, or the user was removed from it. Either way the
    // link is dead; drop it so the caller sees a clean "not linked".
    if (!project || !(await this.isMember(link.projectId, userId))) {
      await this.linkRepo.delete({ id: link.id });
      return null;
    }

    await this.linkRepo
      .update({ id: link.id }, { lastSeenAt: new Date() })
      .catch(() => undefined);

    return { link, project };
  }

  /**
   * Links a directory to a project, replacing any previous link for that
   * directory. Relinking is how a user corrects a wrong choice, so it must not
   * require an explicit unlink first.
   */
  async link(params: {
    userId: string;
    projectId: string;
    workspacePath: string;
    gitRemote?: string | null;
    hostLabel?: string | null;
  }): Promise<{ link: WorkspaceLink; project: Project }> {
    const path = normalizeWorkspacePath(params.workspacePath);
    if (!path) {
      throw new NotFoundException('workspace_path is required');
    }

    const project = await this.projectRepo.findOne({
      where: { id: params.projectId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (!(await this.isMember(params.projectId, params.userId))) {
      // Same message as "not found" upstream would give — don't confirm that a
      // project exists to someone who isn't a member of it.
      throw new NotFoundException('Project not found');
    }

    const existing = await this.linkRepo.findOne({
      where: { userId: params.userId, workspacePath: path },
    });

    const link =
      existing ??
      this.linkRepo.create({
        userId: params.userId,
        workspacePath: path,
      });
    link.projectId = params.projectId;
    link.gitRemote = normalizeGitRemote(params.gitRemote);
    link.hostLabel = params.hostLabel?.trim() || null;
    link.lastSeenAt = new Date();
    await this.linkRepo.save(link);

    return { link, project };
  }

  async unlink(userId: string, workspacePath: string): Promise<boolean> {
    const path = normalizeWorkspacePath(workspacePath);
    if (!path) return false;
    const result = await this.linkRepo.delete({ userId, workspacePath: path });
    return (result.affected ?? 0) > 0;
  }

  /** Every workspace this user has linked, newest first. */
  async listForUser(userId: string): Promise<WorkspaceLink[]> {
    return this.linkRepo.find({
      where: { userId },
      order: { lastSeenAt: 'DESC', createdAt: 'DESC' },
    });
  }

  /**
   * Directories connected to a project, across all its members — what the
   * project's settings page shows. Caller must already be a member.
   */
  async listForProject(
    projectId: string,
    requestingUserId: string,
  ): Promise<WorkspaceLink[]> {
    if (!(await this.isMember(projectId, requestingUserId))) {
      throw new ForbiddenException('Not a member of this project');
    }
    return this.linkRepo.find({
      where: { projectId },
      order: { lastSeenAt: 'DESC', createdAt: 'DESC' },
    });
  }

  async isMember(projectId: string, userId: string): Promise<boolean> {
    const member = await this.memberRepo.findOne({
      where: { projectId, userId },
    });
    return member !== null;
  }
}
