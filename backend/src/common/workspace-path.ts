import * as path from 'path';
import * as os from 'os';

export const DEFAULT_WORKSPACE_ROOT = path.join(
  os.homedir(),
  '.aiproject-manager',
  'workspaces',
);

/**
 * The folder under the workspace base that holds one sub-folder per board.
 * Everything else at the top of the base is a (legacy) project workspace.
 */
export const BOARDS_DIR = 'boards';

export function resolveWorkspaceBase(configured?: string | null): string {
  const trimmed = configured?.trim();
  const base = trimmed && trimmed.length > 0 ? trimmed : DEFAULT_WORKSPACE_ROOT;
  return path.resolve(process.cwd(), base);
}

export function resolveWorkspaceRoot(
  configured: string | null | undefined,
  projectId: string,
): string {
  return path.join(resolveWorkspaceBase(configured), projectId);
}

/**
 * True for a name that is safe to use as ONE path segment: no separators, not
 * `.`/`..`, no NUL, not empty. Ids and folder names pass through this before
 * they are ever joined onto a directory that gets `rm -rf`'d.
 */
export function isSafePathSegment(name: string): boolean {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 255 &&
    name !== '.' &&
    name !== '..' &&
    !name.includes('/') &&
    !name.includes('\\') &&
    !name.includes('\0')
  );
}

/** True when `child` is strictly inside `parent` (not equal to it). */
export function isStrictlyInside(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return (
    rel.length > 0 &&
    rel !== '..' &&
    !rel.startsWith('..' + path.sep) &&
    !path.isAbsolute(rel)
  );
}

/** `<base>/boards` — the parent of every board workspace. */
export function resolveBoardsBase(configured?: string | null): string {
  return path.join(resolveWorkspaceBase(configured), BOARDS_DIR);
}

/**
 * `<base>/boards/<boardId>` — where a board's linked repositories are cloned,
 * one folder each. Throws on a board id that is not a single safe segment, so
 * the result can never point outside `<base>/boards/`.
 */
export function resolveBoardWorkspaceRoot(
  configured: string | null | undefined,
  boardId: string,
): string {
  if (!isSafePathSegment(boardId) || boardId.startsWith('.')) {
    throw new Error(`Unsafe board id for a workspace path: ${boardId}`);
  }
  const boardsBase = resolveBoardsBase(configured);
  const root = path.join(boardsBase, boardId);
  if (!isStrictlyInside(boardsBase, root)) {
    throw new Error(`Board workspace escapes ${boardsBase}: ${root}`);
  }
  return root;
}
