import * as path from 'path';
import * as os from 'os';

export const DEFAULT_WORKSPACE_ROOT = path.join(
  os.homedir(),
  '.aiproject-manager',
  'workspaces',
);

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
