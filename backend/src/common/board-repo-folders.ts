import * as path from 'path';
import { isSafePathSegment, isStrictlyInside } from './workspace-path';

/** The fields of a repository row the folder name is derived from. */
export interface BoardRepoFolderInput {
  /** The repository row's id — the key of the returned map. */
  id: string;
  name: string;
  fullName: string;
}

/**
 * Written at the board root by the clone; read back after a restart and by
 * every AI path that needs to know which folders hold a usable clone. Here
 * rather than in board-clone.service.ts so readers do not import the clone
 * (and, through it, GitService and the ESM-only octokit).
 */
export const BOARD_CLONE_MANIFEST = '.clone-session.json';
/** One `<folder>.log` per repository. Hidden, so it can never clash with a repo folder. */
export const BOARD_CLONE_LOG_DIR = '.clone-logs';
/** Written at the board root by the clone, which owns its content. */
export const BOARD_AGENTS_MD = 'AGENTS.md';

const MAX_SEGMENT = 80;

/**
 * Names a slug could take that would clash with what the clone writes at the
 * board root (`AGENTS.md`; dot-files are already impossible). Compared
 * lower-case, since a case-insensitive disk treats `agents.md` as the same.
 */
const RESERVED = new Set(['agents.md']);

/**
 * A lower-case, filesystem-safe version of one name: anything outside
 * `[a-z0-9._-]` becomes `-`, runs collapse, and leading/trailing `.`/`-` are
 * trimmed so the result is never hidden, never `.`/`..`, and never empty.
 */
export function slugifyRepoSegment(value: string): string {
  const slug = (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.-]+/, '')
    .replace(/[.-]+$/, '')
    .slice(0, MAX_SEGMENT)
    .replace(/[.-]+$/, '');
  return slug.length > 0 ? slug : 'repo';
}

/** The owner half of `owner/name` (the whole thing when there is no slash). */
function ownerOf(fullName: string, name: string): string {
  const full = fullName ?? '';
  const slash = full.lastIndexOf('/');
  if (slash > 0) return full.slice(0, slash);
  return full && full !== name ? full : '';
}

/**
 * The folder each linked repository is cloned into, under the board root.
 *
 * `repos` is in board `position` order. A repository's folder is the slug of
 * its `name`; when two of them would share that slug, each of those uses
 * `<owner>-<name>` instead. Any clash that still remains (same full name on
 * two providers, or a reserved name) gets a `-2`, `-3`… suffix, first come
 * first served in the given order. Every result is a single safe path segment.
 *
 * The clone and every reader of a board workspace (slice 3: the AI features)
 * must use this one function, so they agree on where a repository lives.
 */
export function assignBoardRepoFolders(
  repos: BoardRepoFolderInput[],
): Map<string, string> {
  const baseCounts = new Map<string, number>();
  const bases = repos.map((repo) => slugifyRepoSegment(repo.name));
  for (const base of bases) {
    baseCounts.set(base, (baseCounts.get(base) ?? 0) + 1);
  }

  const result = new Map<string, string>();
  const used = new Set<string>();
  repos.forEach((repo, index) => {
    let candidate = bases[index];
    if ((baseCounts.get(candidate) ?? 0) > 1) {
      const owner = ownerOf(repo.fullName, repo.name);
      if (owner) {
        candidate = slugifyRepoSegment(`${owner}-${repo.name}`);
      }
    }
    let folder = candidate;
    for (let n = 2; used.has(folder) || RESERVED.has(folder); n++) {
      folder = `${candidate}-${n}`;
    }
    if (!isSafePathSegment(folder) || folder.startsWith('.')) {
      // Unreachable given the slug rules; refuse rather than guess.
      throw new Error(`Unsafe repository folder name: ${folder}`);
    }
    used.add(folder);
    result.set(repo.id, folder);
  });
  return result;
}

/**
 * `<boardRoot>/<folder>`, refusing any folder that is not one safe, visible
 * path segment directly under the board root.
 */
export function resolveBoardRepoDir(boardRoot: string, folder: string): string {
  if (!isSafePathSegment(folder) || folder.startsWith('.')) {
    throw new Error(`Unsafe repository folder name: ${folder}`);
  }
  const dir = path.join(boardRoot, folder);
  if (
    !isStrictlyInside(boardRoot, dir) ||
    path.dirname(path.resolve(dir)) !== path.resolve(boardRoot)
  ) {
    throw new Error(`Repository folder escapes the board root: ${folder}`);
  }
  return dir;
}
