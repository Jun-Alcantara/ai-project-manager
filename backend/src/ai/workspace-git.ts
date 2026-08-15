import { Logger } from '@nestjs/common';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';

const run = promisify(execFile);
const logger = new Logger('WorkspaceGit');

/** Git is only ever asked cheap, local questions here, so this is generous. */
const GIT_TIMEOUT_MS = 60_000;

/** Tried in order when a repository has no `origin/HEAD` to read a default off. */
const FALLBACK_DEFAULT_BRANCHES = ['main', 'master'];

export interface RepoCheckout {
  /** Path relative to the workspace root — "." for the repo cloned at the root. */
  repo: string;
  /** The branch actually checked out, or null when nothing could be. */
  branch: string | null;
  /** True when the requested branch was the one checked out. */
  matchedRequest: boolean;
  /** Set when something went wrong; the run continues on whatever is checked out. */
  error?: string;
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd, timeout: GIT_TIMEOUT_MS });
  return stdout.trim();
}

/**
 * Every git repository in the workspace: the primary repo is cloned at the
 * root and a polyrepo backend into `backend/`, so one level down is enough.
 */
export function findRepositories(workspaceRoot: string): string[] {
  const repos: string[] = [];
  if (fs.existsSync(path.join(workspaceRoot, '.git'))) repos.push('.');

  for (const entry of fs.readdirSync(workspaceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    if (fs.existsSync(path.join(workspaceRoot, entry.name, '.git'))) {
      repos.push(entry.name);
    }
  }
  return repos;
}

/** The branch `origin/HEAD` points at, falling back to whatever exists. */
async function defaultBranch(cwd: string): Promise<string | null> {
  try {
    const ref = await git(cwd, ['symbolic-ref', 'refs/remotes/origin/HEAD']);
    const name = ref.replace(/^refs\/remotes\/origin\//, '');
    if (name) return name;
  } catch {
    // A clone that never resolved origin/HEAD — fall through to the guesses.
  }

  for (const candidate of FALLBACK_DEFAULT_BRANCHES) {
    try {
      await git(cwd, [
        'rev-parse',
        '--verify',
        '--quiet',
        `refs/heads/${candidate}`,
      ]);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

async function hasLocalBranch(cwd: string, branch: string): Promise<boolean> {
  try {
    await git(cwd, [
      'rev-parse',
      '--verify',
      '--quiet',
      `refs/heads/${branch}`,
    ]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Supplies an authenticated URL for a given `origin`, so a private repo can be
 * fetched without its credential living in `.git/config`.
 */
export type RemoteAuthResolver = (
  originUrl: string,
) => Promise<string | null> | string | null;

/** The repository's origin URL, or null when there is no origin. */
async function originUrl(cwd: string): Promise<string | null> {
  try {
    return (await git(cwd, ['remote', 'get-url', 'origin'])) || null;
  } catch {
    return null;
  }
}

/**
 * Removes any `user:password@` left in origin by an older clone, so the token
 * stops sitting on disk. Best-effort — a failure here changes nothing else.
 */
async function sanitizeOrigin(cwd: string): Promise<void> {
  const url = await originUrl(cwd);
  if (!url) return;

  let cleaned: string;
  try {
    const parsed = new URL(url);
    if (!parsed.username && !parsed.password) return;
    parsed.username = '';
    parsed.password = '';
    cleaned = parsed.toString();
  } catch {
    return; // scp-style or otherwise unparseable: nothing embedded to strip.
  }

  try {
    await git(cwd, ['remote', 'set-url', 'origin', cleaned]);
    logger.log(`Removed an embedded credential from origin in ${cwd}`);
  } catch {
    // Leave it as it was rather than fail the checkout.
  }
}

/**
 * Fetches the branch so one cut after the clone can still be read. Auth is
 * passed per-fetch rather than read back off origin, which no longer carries
 * it. Best-effort: the credential may since have expired.
 */
async function fetchBranch(
  cwd: string,
  branch: string,
  authForRemote?: RemoteAuthResolver,
): Promise<boolean> {
  const refspec = `${branch}:${branch}`;

  if (authForRemote) {
    const origin = await originUrl(cwd);
    const authed = origin ? await authForRemote(origin) : null;
    if (authed) {
      try {
        await git(cwd, ['fetch', '--depth', '1', authed, refspec]);
        return true;
      } catch {
        // Fall through: a public repo still fetches without credentials.
      }
    }
  }

  try {
    await git(cwd, ['fetch', '--depth', '1', 'origin', refspec]);
    return true;
  } catch {
    return false;
  }
}

async function checkoutOne(
  workspaceRoot: string,
  repo: string,
  branch: string | null,
  authForRemote?: RemoteAuthResolver,
): Promise<RepoCheckout> {
  const cwd = path.join(workspaceRoot, repo);

  // Heals workspaces cloned before origin stopped carrying the token.
  await sanitizeOrigin(cwd);

  const target = branch
    ? (await hasLocalBranch(cwd, branch)) ||
      (await fetchBranch(cwd, branch, authForRemote))
      ? branch
      : null
    : null;

  // No task branch, or one that exists in neither the clone nor the remote —
  // the question is then about the mainline, which is the honest thing to read.
  const resolved = target ?? (await defaultBranch(cwd));
  if (!resolved) {
    return {
      repo,
      branch: null,
      matchedRequest: false,
      error: 'No branch could be resolved in this repository.',
    };
  }

  try {
    await git(cwd, ['checkout', resolved]);
    return { repo, branch: resolved, matchedRequest: resolved === branch };
  } catch (err) {
    // Usually a dirty tree. Reading the wrong branch beats answering nothing,
    // so the current one is reported rather than thrown.
    const current = await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(
      () => null,
    );
    return {
      repo,
      branch: current,
      matchedRequest: false,
      error: `Could not check out "${resolved}": ${
        err instanceof Error ? err.message.split('\n')[0] : 'git failed'
      }`,
    };
  }
}

/**
 * Puts every repository in the workspace on `branch`, or on its default branch
 * when there is none. Never throws: the caller reads the report and carries on.
 */
export async function checkoutTaskBranch(
  workspaceRoot: string,
  branch: string | null,
  authForRemote?: RemoteAuthResolver,
): Promise<RepoCheckout[]> {
  const repos = findRepositories(workspaceRoot);
  const results: RepoCheckout[] = [];

  // Sequential: two clones of the same repo would contend, and there are two
  // of them at most.
  for (const repo of repos) {
    const result = await checkoutOne(
      workspaceRoot,
      repo,
      branch,
      authForRemote,
    );
    logger.log(
      `${workspaceRoot}/${repo}: on "${result.branch ?? 'unknown'}"` +
        (result.error ? ` (${result.error})` : ''),
    );
    results.push(result);
  }
  return results;
}
