import {
  BOARD_AGENTS_MD,
  BOARD_CLONE_LOG_DIR,
  BOARD_CLONE_MANIFEST,
  resolveBoardRepoDir,
} from './board-repo-folders';
import { isSafePathSegment } from './workspace-path';

/** Said by every AI path that needs code and finds none on the board. */
export const NO_CLONED_REPO_MESSAGE =
  'This board has no repository cloned yet.';

/** One repository linked to a board, and where (if anywhere) it is on disk. */
export interface BoardWorkspaceRepo {
  repositoryId: string;
  /** `owner/name`. */
  fullName: string;
  /** The folder under the board root, or null when it was never cloned. */
  folder: string | null;
  /** `<root>/<folder>`, or null with `folder`. */
  dir: string | null;
  /** True when the last clone finished this repository and its `.git` is there. */
  cloned: boolean;
  /** The branch the clone checked out, when known. */
  branch: string | null;
}

/** What every AI path reads before it touches a board's folder. */
export interface BoardWorkspace {
  projectId: string;
  boardId: string;
  boardName: string;
  /** `<base>/boards/<boardId>` — never a git repository itself. */
  root: string;
  /** Every repository linked to the board now, in board order. */
  repos: BoardWorkspaceRepo[];
  /** The subset of `repos` with a usable clone. */
  clonedRepos: BoardWorkspaceRepo[];
}

/** A link row reduced to what the description needs. */
export interface BoardLinkInput {
  repositoryId: string;
  fullName: string;
}

interface ManifestRepo {
  repositoryId: string;
  folder: string;
  status: string;
  branch: string | null;
}

/** The repos a manifest lists, keeping only entries with a safe folder. */
function manifestRepos(manifest: unknown, boardId: string): ManifestRepo[] {
  if (!manifest || typeof manifest !== 'object') return [];
  const m = manifest as { boardId?: unknown; repos?: unknown };
  // A manifest copied in from another board describes someone else's clone.
  if (typeof m.boardId === 'string' && m.boardId !== boardId) return [];
  if (!Array.isArray(m.repos)) return [];
  const out: ManifestRepo[] = [];
  for (const raw of m.repos as unknown[]) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    if (
      typeof r.repositoryId !== 'string' ||
      typeof r.folder !== 'string' ||
      !isSafePathSegment(r.folder) ||
      r.folder.startsWith('.')
    ) {
      continue;
    }
    out.push({
      repositoryId: r.repositoryId,
      folder: r.folder,
      status: typeof r.status === 'string' ? r.status : 'unknown',
      branch: typeof r.branch === 'string' ? r.branch : null,
    });
  }
  return out;
}

/**
 * Pure: joins the board's current links (DB, in board order) with what the
 * last clone left on disk (its manifest, and a `.git` check per folder).
 *
 * The links decide which repositories the board has; the manifest decides
 * where each one lives. A repository on disk but no longer linked is left
 * out — the change that unlinked it has already started a re-clone — and a
 * linked one the manifest does not know is listed as not cloned.
 */
export function describeBoardRepos(
  root: string,
  boardId: string,
  links: BoardLinkInput[],
  manifest: unknown,
  hasGitDir: (dir: string) => boolean,
): BoardWorkspaceRepo[] {
  const onDisk = new Map(
    manifestRepos(manifest, boardId).map((r) => [r.repositoryId, r]),
  );
  return links.map((link) => {
    const entry = onDisk.get(link.repositoryId);
    if (!entry) {
      return {
        repositoryId: link.repositoryId,
        fullName: link.fullName,
        folder: null,
        dir: null,
        cloned: false,
        branch: null,
      };
    }
    let dir: string | null;
    try {
      dir = resolveBoardRepoDir(root, entry.folder);
    } catch {
      dir = null;
    }
    return {
      repositoryId: link.repositoryId,
      fullName: link.fullName,
      folder: dir ? entry.folder : null,
      dir,
      cloned: !!dir && entry.status === 'cloned' && hasGitDir(dir),
      branch: entry.branch,
    };
  });
}

/**
 * The repository list as the AI is told it: one line per cloned repository,
 * `./<folder>/ — owner/name`, then any linked repository it cannot read.
 */
export function formatBoardReposForPrompt(repos: BoardWorkspaceRepo[]): string {
  const cloned = repos.filter((r) => r.cloned && r.folder);
  const missing = repos.filter((r) => !(r.cloned && r.folder));
  const lines: string[] = [];
  if (cloned.length === 0) {
    lines.push('No repository is cloned in this workspace yet.');
  } else {
    for (const repo of cloned) {
      lines.push(
        `- \`./${repo.folder}/\` — ${repo.fullName}${
          repo.branch ? ` (cloned on \`${repo.branch}\`)` : ''
        }`,
      );
    }
  }
  if (missing.length > 0) {
    lines.push(
      `Linked to the board but not cloned, so not readable: ${missing
        .map((r) => r.fullName)
        .join(', ')}.`,
    );
  }
  return lines.join('\n');
}

/** `{{repositories}}`: `folder → owner/name`, one per line, cloned ones only. */
export function formatRepositoriesTemplateValue(
  repos: BoardWorkspaceRepo[],
): string {
  const cloned = repos.filter((r) => r.cloned && r.folder);
  if (cloned.length === 0) return '(no repository cloned yet)';
  return cloned.map((r) => `${r.folder} → ${r.fullName}`).join('\n');
}

/**
 * Why a write to `relPath` (relative to a board root) is refused, or null
 * when it is allowed. The clone owns its manifest, its log folder and the
 * root AGENTS.md; nothing else may write over them.
 */
export function boardWriteRefusal(relPath: string): string | null {
  const parts = relPath
    .split(/[/\\]+/)
    .filter((p) => p.length > 0 && p !== '.');
  if (parts.length === 0) return 'A file path is required.';
  if (parts.some((p) => p === '..')) return 'Path traversal not allowed.';
  const first = parts[0].toLowerCase();
  if (
    first === BOARD_CLONE_LOG_DIR.toLowerCase() ||
    first === BOARD_CLONE_MANIFEST.toLowerCase()
  ) {
    return 'That path belongs to the board clone and cannot be written.';
  }
  if (parts.length === 1 && first === BOARD_AGENTS_MD.toLowerCase()) {
    return 'The board AGENTS.md is generated by the clone and cannot be overwritten.';
  }
  return null;
}
