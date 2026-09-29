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

/** What happened to an upserted block — decides what its history records. */
export type UpsertKind = 'created' | 'edited' | 'moved';

export interface ApplyResult {
  /**
   * Rows to insert or update, with their final position and version. A block
   * re-sent unchanged and still in its place is left out.
   */
  upserts: BlockRow[];
  /** Ids to delete, descendants of deleted blocks included. */
  deletes: string[];
  /** For each upserted id: new, content changed, or only moved. */
  kinds: Record<string, UpsertKind>;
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
 * The ops that make `current` into `tree`: every block of the tree as an
 * upsert, in document order, and a delete for each current block the tree
 * lacks. Blocks that end up unchanged are dropped by applyBlockOps, so a
 * whole-body write still only touches, and only records history for, what
 * really changed.
 */
export function opsForTree(tree: BlockNode[], current: BlockRow[]): BlockOp[] {
  const versions = new Map(current.map((row) => [row.id, row.version]));
  const rows = flattenTree(tree, 0);
  const lastChild = new Map<string | null, string>();
  const ops: BlockOp[] = rows.map((row) => {
    const afterId = lastChild.get(row.parentId) ?? null;
    lastChild.set(row.parentId, row.id);
    return {
      op: 'upsert',
      id: row.id,
      parentId: row.parentId,
      afterId,
      type: row.type,
      props: row.props,
      content: row.content,
      expectedVersion: versions.get(row.id) ?? null,
    };
  });
  const kept = new Set(rows.map((row) => row.id));
  for (const row of current) {
    if (!kept.has(row.id)) {
      ops.push({ op: 'delete', id: row.id, expectedVersion: row.version });
    }
  }
  return ops;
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

  const original = new Set(rows.map((row) => row.id));
  // Blocks this save deletes are still in `working` while upserts are placed
  // (deletes run last), but they must not count as anyone's neighbour.
  const leaving = new Set(
    ops.flatMap((op) => (op.op === 'delete' ? [op.id] : [])),
  );
  const touched = new Set<string>();
  const kinds = new Map<string, UpsertKind>();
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

    const props = op.props ?? {};
    const content = op.content ?? null;
    const existing = working.get(op.id);
    const sameContent =
      !!existing &&
      existing.type === op.type &&
      sameJson(existing.props, props) &&
      sameJson(existing.content, content);
    // A writer re-sends a block whose neighbour changed, since its own
    // afterId did; when it already sits right there, nothing about it moved.
    const inPlace =
      !!existing &&
      existing.parentId === op.parentId &&
      previousSibling(working, existing, leaving) === op.afterId;
    if (sameContent && inPlace) continue;

    const position = inPlace
      ? existing.position
      : placeAfter(working, op, touched);
    working.set(op.id, {
      id: op.id,
      parentId: op.parentId,
      position,
      type: op.type,
      props,
      content,
      version,
    });
    touched.add(op.id);
    kinds.set(
      op.id,
      !original.has(op.id) ? 'created' : sameContent ? 'moved' : 'edited',
    );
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

  const upserts = [...touched].map((id) => working.get(id)!);
  return {
    upserts,
    deletes: [...deletes],
    // A sibling renumbered to make room only changed position.
    kinds: Object.fromEntries(
      upserts.map((row) => [row.id, kinds.get(row.id) ?? 'moved']),
    ),
  };
}

/**
 * JSON equality that ignores key order: props and content come back from
 * jsonb with keys in Postgres's order, not the writer's.
 */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    a === null ||
    b === null ||
    typeof a !== 'object' ||
    typeof b !== 'object'
  ) {
    // `undefined` and `null` both mean "no content".
    return (a ?? null) === (b ?? null);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return (
      a.length === other.length && a.every((v, i) => sameJson(v, other[i]))
    );
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
  for (const key of keys) {
    if (!sameJson(ao[key], bo[key])) return false;
  }
  return true;
}

/**
 * The id of the sibling sitting right before `row`, or null when first,
 * skipping blocks in `ignore`.
 */
function previousSibling(
  working: Map<string, BlockRow>,
  row: BlockRow,
  ignore: Set<string>,
): string | null {
  let best: BlockRow | null = null;
  for (const other of working.values()) {
    if (
      other.parentId === row.parentId &&
      other.id !== row.id &&
      !ignore.has(other.id) &&
      other.position < row.position &&
      (!best || other.position > best.position)
    ) {
      best = other;
    }
  }
  return best?.id ?? null;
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
