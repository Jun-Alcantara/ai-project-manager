/**
 * Pure helpers for a document body stored as one row per BlockNote block:
 * splitting a block tree into rows, putting it back together, and applying a
 * partial save to the rows. No database here, so all of it is unit-testable.
 */
import { randomUUID } from 'node:crypto';

/** A BlockNote block as the editor holds it: the row plus its children. */
export interface BlockNode {
  id: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: BlockNode[];
}

/** One stored block — what a `document_blocks` row carries. */
export interface BlockRow {
  id: string;
  parentId: string | null;
  position: number;
  type: string;
  props: Record<string, unknown>;
  content: unknown;
  version: number;
}

/** Create a block, or change it, move it, or both. */
export interface UpsertBlockOp {
  op: 'upsert';
  id: string;
  /** The block it is nested under; null for the top level. */
  parentId: string | null;
  /** The sibling it comes right after; null to be the first child. */
  afterId: string | null;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  /**
   * The block's version when the writer last saw it; null for a block the
   * writer is creating. Anything else in the row means a conflict.
   */
  expectedVersion: number | null;
}

/** Remove a block, and every block nested under it. */
export interface DeleteBlockOp {
  op: 'delete';
  id: string;
  expectedVersion: number;
}

export type BlockOp = UpsertBlockOp | DeleteBlockOp;

export interface ApplyResult {
  /** Rows to insert or update, with their final position and version. */
  upserts: BlockRow[];
  /** Ids to delete, descendants of deleted blocks included. */
  deletes: string[];
}

export interface ApplyConflict {
  conflicts: { id: string; reason: string }[];
}

/** Gap left between siblings when a whole run is numbered afresh. */
const POSITION_STEP = 1024;
/** Below this, two neighbours are too close to split again, so renumber. */
const MIN_GAP = 1e-6;

/**
 * Splits a tree into rows, siblings numbered in order under each parent. A
 * block with no id, or one repeating an id already seen, gets a fresh one —
 * the id is half the row's key, so a repeat could not be stored.
 */
export function flattenTree(tree: BlockNode[], version: number): BlockRow[] {
  const rows: BlockRow[] = [];
  const seen = new Set<string>();
  const walk = (nodes: BlockNode[], parentId: string | null) => {
    nodes.forEach((node, index) => {
      const id = node.id && !seen.has(node.id) ? node.id : randomUUID();
      seen.add(id);
      rows.push({
        id,
        parentId,
        position: (index + 1) * POSITION_STEP,
        type: node.type,
        props: node.props ?? {},
        content: node.content ?? null,
        version,
      });
      walk(node.children ?? [], id);
    });
  };
  walk(tree, null);
  return rows;
}

/**
 * Rebuilds the tree from rows. A row whose parent is missing is dropped along
 * with everything under it — it cannot be placed, and the save path never
 * leaves one behind.
 */
export function buildTree(rows: BlockRow[]): BlockNode[] {
  const byParent = new Map<string | null, BlockRow[]>();
  for (const row of rows) {
    const siblings = byParent.get(row.parentId) ?? [];
    siblings.push(row);
    byParent.set(row.parentId, siblings);
  }
  const build = (parentId: string | null): BlockNode[] =>
    (byParent.get(parentId) ?? [])
      .sort((a, b) => a.position - b.position)
      .map((row) => {
        const node: BlockNode = {
          id: row.id,
          type: row.type,
          props: row.props,
        };
        // A block that holds no content (an image, a divider) has the key
        // absent in BlockNote, not null.
        if (row.content !== null && row.content !== undefined) {
          node.content = row.content;
        }
        node.children = build(row.id);
        return node;
      });
  return build(null);
}

/**
 * Applies a partial save to a document's rows. Every op is checked against the
 * version its writer saw before anything is applied, so a save lands whole or
 * not at all.
 *
 * Upserts run in the order given, and each is placed right after its `afterId`
 * as things stand at that moment — so ops listed in document order (parents
 * before children, earlier siblings first) reproduce the writer's tree. Deletes
 * run after every upsert, so a child moved out of a deleted block in the same
 * save survives.
 */
export function applyBlockOps(
  rows: BlockRow[],
  ops: BlockOp[],
  version: number,
): ApplyResult | ApplyConflict {
  const working = new Map(rows.map((row) => [row.id, { ...row }]));
  const conflicts: { id: string; reason: string }[] = [];

  for (const op of ops) {
    const row = working.get(op.id);
    if (op.op === 'delete') {
      // Already gone is what the writer wanted anyway.
      if (row && row.version !== op.expectedVersion) {
        conflicts.push({ id: op.id, reason: 'changed since you loaded it' });
      }
    } else if (op.expectedVersion === null) {
      if (row) conflicts.push({ id: op.id, reason: 'already exists' });
    } else if (!row) {
      conflicts.push({ id: op.id, reason: 'deleted since you loaded it' });
    } else if (row.version !== op.expectedVersion) {
      conflicts.push({ id: op.id, reason: 'changed since you loaded it' });
    }
  }
  if (conflicts.length > 0) return { conflicts };

  const touched = new Set<string>();
  for (const op of ops) {
    if (op.op !== 'upsert') continue;

    if (op.parentId !== null && !working.has(op.parentId)) {
      conflicts.push({
        id: op.id,
        reason: 'its parent block no longer exists',
      });
      break;
    }
    if (op.parentId === op.id || isDescendant(working, op.parentId, op.id)) {
      conflicts.push({ id: op.id, reason: 'cannot be nested inside itself' });
      break;
    }
    if (op.afterId !== null) {
      const after = working.get(op.afterId);
      if (!after || after.parentId !== op.parentId || op.afterId === op.id) {
        conflicts.push({
          id: op.id,
          reason: 'the block it should follow is no longer there',
        });
        break;
      }
    }

    const position = placeAfter(working, op, touched);
    working.set(op.id, {
      id: op.id,
      parentId: op.parentId,
      position,
      type: op.type,
      props: op.props ?? {},
      content: op.content ?? null,
      version,
    });
    touched.add(op.id);
  }
  if (conflicts.length > 0) return { conflicts };

  const deletes = new Set<string>();
  for (const op of ops) {
    if (op.op !== 'delete' || !working.has(op.id)) continue;
    for (const id of subtreeIds(working, op.id)) {
      deletes.add(id);
      working.delete(id);
      touched.delete(id);
    }
  }

  return {
    upserts: [...touched].map((id) => working.get(id)!),
    deletes: [...deletes],
  };
}

/**
 * A position for `op.id` right after `op.afterId` under `op.parentId`, or
 * first when there is no afterId. Renumbers the siblings (marking them
 * touched) when the gap has been halved too many times to split again.
 */
function placeAfter(
  working: Map<string, BlockRow>,
  op: UpsertBlockOp,
  touched: Set<string>,
): number {
  const siblings = () =>
    [...working.values()]
      .filter((row) => row.parentId === op.parentId && row.id !== op.id)
      .sort((a, b) => a.position - b.position);

  const slot = (list: BlockRow[]) => {
    const index =
      op.afterId === null ? -1 : list.findIndex((r) => r.id === op.afterId);
    const before = index >= 0 ? list[index].position : null;
    const next = list[index + 1]?.position ?? null;
    return { before, next };
  };

  let { before, next } = slot(siblings());
  if (before !== null && next !== null && next - before < MIN_GAP) {
    siblings().forEach((row, i) => {
      row.position = (i + 1) * POSITION_STEP;
      touched.add(row.id);
    });
    ({ before, next } = slot(siblings()));
  }

  if (before === null && next === null) return POSITION_STEP;
  if (before === null) return next - POSITION_STEP;
  if (next === null) return before + POSITION_STEP;
  return (before + next) / 2;
}

/** True when `id` is `ancestorId` or sits somewhere under it. */
function isDescendant(
  working: Map<string, BlockRow>,
  id: string | null,
  ancestorId: string,
): boolean {
  let current = id;
  const seen = new Set<string>();
  while (current !== null && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = working.get(current)?.parentId ?? null;
  }
  return false;
}

/** `rootId` and every block nested under it. */
function subtreeIds(working: Map<string, BlockRow>, rootId: string): string[] {
  const ids = [rootId];
  for (let i = 0; i < ids.length; i++) {
    for (const row of working.values()) {
      if (row.parentId === ids[i]) ids.push(row.id);
    }
  }
  return ids;
}
