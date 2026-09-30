/**
 * Pure helpers over `document_block_revisions`: putting a past version of a
 * document back together, comparing two versions, and turning one save into
 * revision writes (merging it into the writer's open editing session). No
 * database here — see DocumentBlockRevision for the storage semantics.
 */
import { sameJson, type BlockRow, type UpsertKind } from './block-tree';
import type { BlockRevisionKind } from '../entities/document-block-revision.entity';

/** Saves this close together, by one person to one block, are one session. */
export const SESSION_WINDOW_MS = 10 * 60 * 1000;

/** The revision fields the helpers here read. */
export interface RevisionState {
  id: string;
  blockId: string;
  version: number;
  kind: BlockRevisionKind;
  parentId: string | null;
  position: number | null;
  hasContent: boolean;
  type: string | null;
  props: Record<string, unknown> | null;
  content: unknown;
  userId: string | null;
  updatedAt: Date;
}

/** A block as a diff reports it: no children, no placement. */
export interface DiffBlock {
  id: string;
  type: string;
  props: Record<string, unknown>;
  content?: unknown;
}

export interface VersionDiff {
  added: DiffBlock[];
  removed: DiffBlock[];
  edited: { before: DiffBlock; after: DiffBlock }[];
  /** Ids of blocks whose place changed but whose content did not. */
  moved: string[];
}

/**
 * The document as rows at one version, from two per-block picks made at that
 * version: `placements` — each block's latest revision of any kind — and
 * `contents` — each block's latest revision with content. A block whose
 * latest revision is a delete is gone.
 */
export function stateFromRevisions(
  placements: RevisionState[],
  contents: RevisionState[],
): BlockRow[] {
  const contentById = new Map(contents.map((r) => [r.blockId, r]));
  const rows: BlockRow[] = [];
  for (const placed of placements) {
    if (placed.kind === 'deleted') continue;
    const body = contentById.get(placed.blockId);
    // Cannot happen while the pruning job keeps content with every kept
    // revision; dropping the block beats inventing its content.
    if (!body || body.type === null) continue;
    rows.push({
      id: placed.blockId,
      parentId: placed.parentId,
      position: placed.position ?? 0,
      type: body.type,
      props: body.props ?? {},
      content: body.content ?? null,
      version: placed.version,
    });
  }
  return rows;
}

/** What changed between two versions' rows, block by block. */
export function diffStates(before: BlockRow[], after: BlockRow[]): VersionDiff {
  const was = new Map(before.map((row) => [row.id, row]));
  const now = new Map(after.map((row) => [row.id, row]));
  // Order is compared among blocks both versions have, so the block after an
  // inserted or removed one does not count as moved.
  const shared = new Set(after.filter((r) => was.has(r.id)).map((r) => r.id));
  const beforeOrder = siblingOrder(before.filter((r) => shared.has(r.id)));
  const afterOrder = siblingOrder(after.filter((r) => shared.has(r.id)));
  const diff: VersionDiff = { added: [], removed: [], edited: [], moved: [] };

  for (const row of after) {
    const old = was.get(row.id);
    if (!old) {
      diff.added.push(toDiffBlock(row));
      continue;
    }
    const sameContent =
      old.type === row.type &&
      sameJson(old.props, row.props) &&
      sameJson(old.content, row.content);
    if (!sameContent) {
      diff.edited.push({ before: toDiffBlock(old), after: toDiffBlock(row) });
    } else if (
      old.parentId !== row.parentId ||
      beforeOrder.get(row.id) !== afterOrder.get(row.id)
    ) {
      diff.moved.push(row.id);
    }
  }
  for (const row of before) {
    if (!now.has(row.id)) diff.removed.push(toDiffBlock(row));
  }
  return diff;
}

/** A pending revision write for one changed block. */
export type RevisionWrite =
  | { action: 'insert'; revision: Omit<RevisionState, 'id'> }
  | {
      action: 'update';
      id: string;
      revision: Omit<RevisionState, 'id' | 'blockId'>;
    }
  | { action: 'remove'; id: string };

/**
 * Turns one save into revision writes. A change merges into the block's
 * latest revision when that revision is the same person's and was last
 * touched inside the session window — history then keeps one entry per
 * editing session, not one per autosave. Anything else starts a new revision.
 *
 * `current` holds the rows as they are after the save, so a merged revision
 * that must carry content can take it from there even when this save was
 * only a move.
 */
export function planRevisions(input: {
  kinds: Record<string, UpsertKind>;
  deletes: string[];
  current: Map<string, BlockRow>;
  latest: Map<string, RevisionState>;
  version: number;
  userId: string | null;
  now: Date;
  /**
   * False for deliberate whole-document writes — a restore, a full replace —
   * which must stand as their own version. Merged, a restore that removes a
   * block added minutes earlier would erase that addition from history.
   */
  merge?: boolean;
}): RevisionWrite[] {
  const { kinds, deletes, current, latest, version, userId, now } = input;
  const merge = input.merge ?? true;
  const writes: RevisionWrite[] = [];

  const openSession = (blockId: string) => {
    const last = latest.get(blockId);
    return merge &&
      last &&
      userId !== null &&
      last.userId === userId &&
      now.getTime() - last.updatedAt.getTime() < SESSION_WINDOW_MS
      ? last
      : null;
  };

  for (const [blockId, kind] of Object.entries(kinds)) {
    const row = current.get(blockId)!;
    const session = openSession(blockId);
    const carriesContent = kind !== 'moved';

    if (!session) {
      writes.push({
        action: 'insert',
        revision: {
          blockId,
          version,
          kind,
          parentId: row.parentId,
          position: row.position,
          hasContent: carriesContent,
          type: carriesContent ? row.type : null,
          props: carriesContent ? row.props : null,
          content: carriesContent ? row.content : null,
          userId,
          updatedAt: now,
        },
      });
      continue;
    }

    // Merged: born in this session stays "created"; otherwise it is an edit
    // if either the session or this save changed content, else a move.
    const hasContent = session.hasContent || carriesContent;
    const mergedKind: BlockRevisionKind =
      session.kind === 'created' || kind === 'created'
        ? 'created'
        : hasContent
          ? 'edited'
          : 'moved';
    writes.push({
      action: 'update',
      id: session.id,
      revision: {
        version,
        kind: mergedKind,
        parentId: row.parentId,
        position: row.position,
        hasContent,
        type: hasContent ? row.type : null,
        props: hasContent ? row.props : null,
        content: hasContent ? row.content : null,
        userId,
        updatedAt: now,
      },
    });
  }

  for (const blockId of deletes) {
    const session = openSession(blockId);
    if (session?.kind === 'created') {
      // Made and removed in one sitting: it never existed at any version
      // someone can go back to, so it leaves no history at all.
      writes.push({ action: 'remove', id: session.id });
      continue;
    }
    const revision = {
      version,
      kind: 'deleted' as const,
      parentId: null,
      position: null,
      hasContent: false,
      type: null,
      props: null,
      content: null,
      userId,
      updatedAt: now,
    };
    writes.push(
      session
        ? { action: 'update', id: session.id, revision }
        : { action: 'insert', revision: { blockId, ...revision } },
    );
  }

  return writes;
}

function toDiffBlock(row: BlockRow): DiffBlock {
  const block: DiffBlock = { id: row.id, type: row.type, props: row.props };
  if (row.content !== null && row.content !== undefined) {
    block.content = row.content;
  }
  return block;
}

/** Each block's previous sibling, which is what "moved" is judged by. */
function siblingOrder(rows: BlockRow[]): Map<string, string | null> {
  const byParent = new Map<string | null, BlockRow[]>();
  for (const row of rows) {
    const list = byParent.get(row.parentId) ?? [];
    list.push(row);
    byParent.set(row.parentId, list);
  }
  const order = new Map<string, string | null>();
  for (const list of byParent.values()) {
    list.sort((a, b) => a.position - b.position);
    list.forEach((row, i) => order.set(row.id, i > 0 ? list[i - 1].id : null));
  }
  return order;
}
