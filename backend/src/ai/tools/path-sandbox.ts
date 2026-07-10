import * as path from 'path';
import * as fs from 'fs';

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
