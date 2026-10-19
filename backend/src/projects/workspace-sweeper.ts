import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  BOARDS_DIR,
  isSafePathSegment,
  resolveWorkspaceBase,
} from '../common/workspace-path';
import { dirSize } from './clone-process';

export type WorkspaceKind = 'project' | 'board';

export interface WorkspaceDir {
  /** `project:<id>` or `board:<id>` — unique across both kinds. */
  key: string;
  kind: WorkspaceKind;
  id: string;
  dir: string;
}

export function workspaceKey(kind: WorkspaceKind, id: string): string {
  return `${kind}:${id}`;
}

/**
 * Files a board clone writes into its root before anything else. A board
 * folder without one of them was not made by a clone and is never evicted.
 * (Literal copies of BOARD_CLONE_MANIFEST / BOARD_CLONE_LOG_DIR in
 * board-clone.service.ts, which imports this file.)
 */
export const BOARD_CLONE_MARKERS = ['.clone-session.json', '.clone-logs'];

/** Project and board ids are Postgres-generated UUIDs. */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isWorkspaceId(name: string): boolean {
  return isSafePathSegment(name) && UUID_RE.test(name);
}

/**
 * Which directories under the workspace base are workspaces, and of what
 * kind. Pure: the caller lists the directory names and answers the marker
 * check.
 *
 * Only a folder a clone plausibly made is ever returned, because everything
 * returned can be `rm -rf`'d. WORKSPACE_ROOT is free-form, so the base may
 * well hold other things (a source tree, a home directory).
 *
 * - `topLevel`: directory names directly under `<base>`. A project
 *   workspace only when the name is a UUID (a project id).
 * - `boardLevel`: directory names directly under `<base>/boards`. A board
 *   workspace only when the name is a UUID (a board id) AND
 *   `hasBoardMarker(dir)` says the folder holds a clone's manifest or log
 *   folder.
 */
export function classifyWorkspaceDirs(
  base: string,
  topLevel: string[],
  boardLevel: string[],
  hasBoardMarker: (dir: string) => boolean,
): WorkspaceDir[] {
  const projects = topLevel
    .filter((name) => isWorkspaceId(name) && name !== BOARDS_DIR)
    .map<WorkspaceDir>((id) => ({
      key: workspaceKey('project', id),
      kind: 'project',
      id,
      dir: path.join(base, id),
    }));
  const boards = boardLevel
    .filter(isWorkspaceId)
    .map<WorkspaceDir>((id) => ({
      key: workspaceKey('board', id),
      kind: 'board',
      id,
      dir: path.join(base, BOARDS_DIR, id),
    }))
    .filter((entry) => hasBoardMarker(entry.dir));
  return [...projects, ...boards];
}

/**
 * A base that is obviously not a dedicated workspace folder: the filesystem
 * root, the home directory, or the server's own working directory. The sweep
 * refuses to run against one of these at all.
 */
export function isUnsafeSweepBase(
  base: string,
  home: string,
  cwd: string,
): boolean {
  const resolved = path.resolve(base);
  return (
    resolved === path.parse(resolved).root ||
    resolved === path.resolve(home) ||
    resolved === path.resolve(cwd)
  );
}

function hasBoardMarkerOnDisk(dir: string): boolean {
  return BOARD_CLONE_MARKERS.some((marker) =>
    fs.existsSync(path.join(dir, marker)),
  );
}

export interface SweepOptions {
  /**
   * Kinds the sweep may delete. Every kind still counts toward the disk
   * budget. Board clones pass `['board']` until the AI reads board folders
   * (slice 3): until then the project workspace is what the AI uses, and a
   * board clone must not take it away.
   */
  evictKinds?: WorkspaceKind[];
}

/**
 * Pure plan for one sweep: which entries to try deleting, in order, and why.
 * `entries` must already exclude the workspace about to be cloned.
 */
export function planSweep<
  T extends WorkspaceDir & { mtimeMs: number; bytes: number },
>(
  entries: T[],
  opts: {
    now: number;
    maxAgeDays: number;
    maxBytes: number;
    evictKinds: WorkspaceKind[];
  },
  tryDrop: (entry: T, reason: string) => boolean,
): void {
  const evictable = (e: T) => opts.evictKinds.includes(e.kind);
  const cutoff = opts.now - opts.maxAgeDays * 24 * 60 * 60 * 1000;
  const live = entries.filter(
    (e) =>
      !(
        evictable(e) &&
        e.mtimeMs < cutoff &&
        tryDrop(e, `idle > ${opts.maxAgeDays}d`)
      ),
  );

  // Oldest first, until the remainder fits. Kinds that may not be evicted
  // still count toward the total, so they push the others out sooner.
  live.sort((a, b) => a.mtimeMs - b.mtimeMs);
  let total = live.reduce((sum, e) => sum + e.bytes, 0);
  for (const entry of live) {
    if (total <= opts.maxBytes) break;
    if (!evictable(entry)) continue;
    if (tryDrop(entry, 'over the disk budget')) total -= entry.bytes;
  }
}

/** Says whether a workspace has a clone running in it right now. */
type BusyCheck = (kind: WorkspaceKind, id: string) => boolean;

/** Told after the sweep deleted a workspace folder. */
type EvictListener = (kind: WorkspaceKind, id: string) => void;

function listDirNames(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

/**
 * The disk sweep shared by project and board clones. Each clone service
 * registers a busy check so neither can evict a workspace the other is
 * writing into.
 */
@Injectable()
export class WorkspaceSweeper {
  private readonly logger = new Logger(WorkspaceSweeper.name);
  private readonly busyChecks: BusyCheck[] = [];
  private readonly evictListeners: EvictListener[] = [];

  constructor(private readonly configService: ConfigService) {}

  registerBusyCheck(check: BusyCheck): void {
    this.busyChecks.push(check);
  }

  /**
   * Calls `listener` after the sweep deletes a workspace, so whoever caches
   * what that folder held (the AI agents' prompts) can forget it.
   */
  onEvict(listener: EvictListener): void {
    this.evictListeners.push(listener);
  }

  private notifyEvicted(entry: WorkspaceDir): void {
    for (const listener of this.evictListeners) {
      try {
        listener(entry.kind, entry.id);
      } catch (err) {
        this.logger.warn(
          `An evict listener failed for ${entry.kind} workspace ${entry.id}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
  }

  private isBusy(entry: WorkspaceDir): boolean {
    return this.busyChecks.some((check) => {
      try {
        return check(entry.kind, entry.id);
      } catch {
        return true; // Unsure means keep it.
      }
    });
  }

  /**
   * Deletes workspaces that have gone cold, then keeps deleting the oldest
   * until the base directory fits its budget. `keepKey` (see `workspaceKey`)
   * is the clone about to run, and is never a candidate; neither is any
   * workspace with a clone running.
   *
   * Best-effort throughout: failing to reclaim space must not fail the clone
   * that triggered the sweep.
   */
  sweep(keepKey: string, options: SweepOptions = {}): void {
    const evictKinds = options.evictKinds ?? ['project', 'board'];
    const base = resolveWorkspaceBase(
      this.configService.get<string>('WORKSPACE_ROOT'),
    );
    if (isUnsafeSweepBase(base, os.homedir(), process.cwd())) {
      this.logger.warn(
        `Not sweeping ${base}: WORKSPACE_ROOT should be a folder of its own`,
      );
      return;
    }
    const maxAgeDays = Number(
      this.configService.get<string>('WORKSPACE_RETENTION_DAYS', '14'),
    );
    const maxBytes =
      Number(this.configService.get<string>('WORKSPACE_MAX_GB', '8')) *
      1024 ** 3;

    let entries: (WorkspaceDir & { mtimeMs: number; bytes: number })[];
    try {
      if (!fs.existsSync(base)) return;
      entries = classifyWorkspaceDirs(
        base,
        listDirNames(base),
        listDirNames(path.join(base, BOARDS_DIR)),
        hasBoardMarkerOnDisk,
      )
        .filter((e) => e.key !== keepKey)
        .map((e) => ({
          ...e,
          mtimeMs: fs.statSync(e.dir).mtimeMs,
          bytes: dirSize(e.dir),
        }));
    } catch {
      return; // Base directory unreadable — nothing to sweep.
    }

    const drop = (entry: WorkspaceDir, reason: string): boolean => {
      if (this.isBusy(entry)) return false;
      try {
        fs.rmSync(entry.dir, { recursive: true, force: true });
        this.logger.log(
          `Evicted ${entry.kind} workspace ${entry.id} (${reason})`,
        );
        this.notifyEvicted(entry);
        return true;
      } catch (err) {
        this.logger.warn(
          `Could not evict ${entry.kind} workspace ${entry.id}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        return false;
      }
    };

    planSweep(
      entries,
      { now: Date.now(), maxAgeDays, maxBytes, evictKinds },
      drop,
    );
  }
}
