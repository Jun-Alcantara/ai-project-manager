import type { DocumentBlockOp } from "@/lib/api";

/** A BlockNote block as `editor.document` hands it out. */
interface Block {
  id: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: Block[];
}

/** Where a block sits and what it holds — everything a row stores. */
interface Placed {
  parentId: string | null;
  afterId: string | null;
  type: string;
  props: Record<string, unknown>;
  content: unknown;
}

/** Every block of a tree by id, in document order (parents first). */
function place(tree: Block[]): Map<string, Placed> {
  const out = new Map<string, Placed>();
  const walk = (nodes: Block[], parentId: string | null) => {
    nodes.forEach((node, index) => {
      out.set(node.id, {
        parentId,
        afterId: index > 0 ? nodes[index - 1].id : null,
        type: node.type,
        props: node.props ?? {},
        content: node.content ?? null,
      });
      walk(node.children ?? [], node.id);
    });
  };
  walk(tree, null);
  return out;
}

/**
 * JSON equality that ignores key order. The backend stores props and content
 * as jsonb, which hands keys back in its own order, so a plain stringify
 * compare would see every block as changed.
 */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    // `undefined` and `null` both mean "no content".
    return (a ?? null) === (b ?? null);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((v, i) => sameJson(v, other[i]));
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
 * The ops that turn the last-saved tree into the current one: an upsert for
 * each block that is new, edited or moved, in document order — the order the
 * backend needs to place each one after its previous sibling — and a delete
 * for each block that is gone.
 *
 * `versions` is each block's version as last seen from the server; it goes out
 * as `expectedVersion`, so a block someone else changed in the meantime makes
 * the save fail instead of overwriting them.
 */
export function diffBlocks(
  saved: unknown[],
  current: unknown[],
  versions: Record<string, number>,
): DocumentBlockOp[] {
  const before = place(saved as Block[]);
  const after = place(current as Block[]);
  const ops: DocumentBlockOp[] = [];

  for (const [id, now] of after) {
    const was = before.get(id);
    const unchanged =
      was &&
      was.parentId === now.parentId &&
      was.afterId === now.afterId &&
      was.type === now.type &&
      sameJson(was.props, now.props) &&
      sameJson(was.content, now.content);
    if (unchanged) continue;
    ops.push({
      op: "upsert",
      id,
      parentId: now.parentId,
      afterId: now.afterId,
      type: now.type,
      props: now.props,
      content: now.content ?? undefined,
      expectedVersion: was ? (versions[id] ?? null) : null,
    });
  }

  for (const id of before.keys()) {
    if (!after.has(id)) {
      ops.push({ op: "delete", id, expectedVersion: versions[id] ?? 0 });
    }
  }

  return ops;
}
