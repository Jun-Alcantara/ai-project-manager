import * as path from 'path';
import * as fs from 'fs';
import { isStrictlyInside } from '../../common/workspace-path';

/** Like `existsSync`, but true for a symlink even when its target is gone. */
function lexists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function insideOrEqual(root: string, p: string): boolean {
  return p === root || isStrictlyInside(root, p);
}

/**
 * The absolute path to write `requestedPath` to, with its parent folders
 * created. Unlike a plain `path.resolve` check, this follows symlinks: a
 * cloned repository can commit a link such as `docs -> ../../<otherBoard>`,
 * and a write through it must not land outside the workspace. Refuses a
 * target that is itself a symlink or a directory. Throws on any refusal.
 */
export function resolveSafeWritePath(
  workspaceRoot: string,
  requestedPath: string,
): string {
  const root = path.resolve(workspaceRoot);
  let realRoot: string;
  try {
    realRoot = fs.realpathSync(root);
  } catch {
    throw new Error(`Workspace root does not exist: ${workspaceRoot}`);
  }

  const target = path.resolve(root, requestedPath);
  if (!isStrictlyInside(root, target)) {
    throw new Error(`"${requestedPath}" is outside the workspace`);
  }

  // Check the deepest folder that already exists before creating anything,
  // so `mkdirSync` never follows a link out of the workspace.
  const parent = path.dirname(target);
  let existing = parent;
  while (!lexists(existing) && existing !== root) {
    existing = path.dirname(existing);
  }
  let realExisting: string;
  try {
    realExisting = fs.realpathSync(existing);
  } catch {
    throw new Error(`"${requestedPath}" goes through a broken link`);
  }
  if (!insideOrEqual(realRoot, realExisting)) {
    throw new Error(`"${requestedPath}" is outside the workspace`);
  }

  fs.mkdirSync(parent, { recursive: true });
  if (!insideOrEqual(realRoot, fs.realpathSync(parent))) {
    throw new Error(`"${requestedPath}" is outside the workspace`);
  }

  if (lexists(target)) {
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink()) {
      throw new Error(`"${requestedPath}" is a symlink and cannot be written`);
    }
    if (stat.isDirectory()) {
      throw new Error(`"${requestedPath}" is a directory`);
    }
  }

  return target;
}

export function resolveSafePath(
  workspaceRoot: string,
  requestedPath: string,
): string {
  const normalizedRoot = path.resolve(workspaceRoot);

  if (!fs.existsSync(normalizedRoot)) {
    throw new Error(`Workspace root does not exist: ${workspaceRoot}`);
  }

  const resolved = path.resolve(normalizedRoot, requestedPath);

  let realPath: string;
  try {
    realPath = fs.realpathSync(resolved);
  } catch {
    throw new Error(`Path not found: ${requestedPath}`);
  }

  const rootWithSep = normalizedRoot + path.sep;
  if (!realPath.startsWith(rootWithSep) && realPath !== normalizedRoot) {
    throw new Error(
      `Access denied: "${requestedPath}" is outside the workspace`,
    );
  }

  return realPath;
}
