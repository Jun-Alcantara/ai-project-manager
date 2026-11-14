import { spawn, spawnSync, type ChildProcess } from 'child_process';
import type { ConfigService } from '@nestjs/config';

/**
 * Pieces of a `git clone` run shared by the project clone (`CloneService`)
 * and the per-board clone (`BoardCloneService`).
 */

/**
 * Arguments for `git clone`, minus the URL and target.
 *
 * Shallow by default. Agents read the working tree, and `checkoutTaskBranch`
 * pulls any branch it needs with its own `fetch --depth 1`, so history is
 * dead weight on a metered disk. Set CLONE_DEPTH=0 for a full clone if some
 * repository genuinely needs one.
 */
export function gitCloneArgs(config: ConfigService): string[] {
  const depth = Number(config.get<string>('CLONE_DEPTH', '1'));
  if (!Number.isFinite(depth) || depth <= 0) {
    return ['--progress'];
  }
  return ['--progress', '--depth', String(depth), '--single-branch'];
}

/** Strips `user:token@` out of any URL in a line of git output. */
export function redactCredentials(line: string): string {
  return line.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/gi, '$1');
}

export interface GitCloneRun {
  /** Resolves with the exit code (null when killed), or rejects on spawn failure. */
  result: Promise<number | null>;
  child: ChildProcess;
}

/**
 * Spawns `git clone <args>` and feeds every non-empty output line (with any
 * credential redacted) to `onLine`. Never prompts for a password: a bad
 * credential fails the run instead of hanging it.
 */
export function runGitClone(
  args: string[],
  onLine: (line: string) => void,
): GitCloneRun {
  const child = spawn('git', ['clone', ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });

  const handleData = (data: Buffer) => {
    for (const line of data.toString().split('\n').filter(Boolean)) {
      onLine(redactCredentials(line));
    }
  };
  child.stdout?.on('data', handleData);
  child.stderr?.on('data', handleData);

  const result = new Promise<number | null>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve(code));
  });
  return { result, child };
}

/** Points origin at a credential-free URL. Returns false if git refused. */
export function resetOrigin(repoDir: string, cleanUrl: string): boolean {
  const result = spawnSync(
    'git',
    ['-C', repoDir, 'remote', 'set-url', 'origin', cleanUrl],
    { stdio: 'ignore' },
  );
  return result.status === 0;
}

/** The branch checked out in `repoDir`, or null when it cannot be read. */
export function currentBranch(repoDir: string): string | null {
  const result = spawnSync(
    'git',
    ['-C', repoDir, 'rev-parse', '--abbrev-ref', 'HEAD'],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) return null;
  const name = String(result.stdout).trim();
  return name && name !== 'HEAD' ? name : null;
}

/** Size of a directory in bytes. Returns 0 if it cannot be measured. */
export function dirSize(dir: string): number {
  const result = spawnSync('du', ['-sb', dir], { encoding: 'utf8' });
  if (result.status !== 0) return 0;
  return Number(String(result.stdout).split('\t')[0]) || 0;
}
