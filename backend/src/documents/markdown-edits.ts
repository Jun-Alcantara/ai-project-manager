/**
 * Turns an AI agent's edits — "replace this block with this markdown",
 * "insert this after that block", "delete this one" — into the same block ops
 * the editor's autosave sends, so both go through applyBlockOps and its
 * version check. Pure: the markdown arrives already parsed into blocks.
 */
import type { BlockNode, BlockOp, BlockRow } from './block-tree';

export type MarkdownEdit =
  | {
      op: 'replace';
      id: string;
      expectedVersion: number;
      /** The replacement markdown, parsed. Must hold at least one block. */
      blocks: BlockNode[];
    }
  | {
      op: 'insert';
      blocks: BlockNode[];
      /** Insert right after this block, as its sibling. */
      afterId?: string;
      /** Without afterId: the start or end of the document (default end). */
      position?: 'start' | 'end';
    }
  | { op: 'delete'; id: string; expectedVersion: number };

/**
 * Plans the ops for a list of edits, applied in order against a model of the
 * document that each edit updates — so "insert at the end" after an earlier
 * insert lands after that one. Existence and versions are left to
 * applyBlockOps, which refuses a stale or vanished block as a conflict; only
 * mistakes the agent can fix by changing its request come back as `error`.
 */
export function planMarkdownEdits(
  rows: BlockRow[],
  edits: MarkdownEdit[],
): { ops: BlockOp[] } | { error: string } {
  // Each parent's children in order: the model placements are read from.
  const children = new Map<string | null, string[]>();
  for (const row of [...rows].sort((a, b) => a.position - b.position)) {
    const list = children.get(row.parentId) ?? [];
    list.push(row.id);
    children.set(row.parentId, list);
  }
  const parentOf = new Map(rows.map((row) => [row.id, row.parentId]));
  const ops: BlockOp[] = [];

  const siblingsOf = (parentId: string | null) => {
    let list = children.get(parentId);
    if (!list) {
      list = [];
      children.set(parentId, list);
    }
    return list;
  };

  /** Emits `nodes` (and their subtrees) as new blocks after `afterId`. */
  const insertNodes = (
    nodes: BlockNode[],
    parentId: string | null,
    afterId: string | null,
  ) => {
    let previous = afterId;
    for (const node of nodes) {
      const list = siblingsOf(parentId);
      list.splice(
        previous === null ? 0 : list.indexOf(previous) + 1,
        0,
        node.id,
      );
      parentOf.set(node.id, parentId);
      ops.push({
        op: 'upsert',
        id: node.id,
        parentId,
        afterId: previous,
        type: node.type,
        props: node.props ?? {},
        content: node.content,
        expectedVersion: null,
      });
      insertNodes(node.children ?? [], node.id, null);
      previous = node.id;
    }
  };

  for (const edit of edits) {
    if (edit.op === 'delete') {
      ops.push({
        op: 'delete',
        id: edit.id,
        expectedVersion: edit.expectedVersion,
      });
      const parentId = parentOf.get(edit.id);
      if (parentId !== undefined) {
        const list = siblingsOf(parentId);
        list.splice(list.indexOf(edit.id), 1);
      }
      continue;
    }

    if (edit.blocks.length === 0) {
      return {
        error: `The markdown for ${edit.op === 'replace' ? `block ${edit.id}` : 'an insert'} is empty — use a delete to remove a block`,
      };
    }

    if (edit.op === 'replace') {
      const [first, ...rest] = edit.blocks;
      const known = parentOf.has(edit.id);
      const parentId = known ? parentOf.get(edit.id)! : null;
      const list = siblingsOf(parentId);
      const index = list.indexOf(edit.id);
      // An unknown id still goes out as an upsert with its expected version:
      // applyBlockOps then reports it as a conflict ("deleted since you
      // loaded it"), which tells the agent to re-read, rather than an error.
      ops.push({
        op: 'upsert',
        id: edit.id,
        parentId,
        afterId: known && index > 0 ? list[index - 1] : null,
        type: first.type,
        props: first.props ?? {},
        content: first.content,
        expectedVersion: edit.expectedVersion,
      });
      if (!known) continue;
      // The block keeps its own children; any the markdown nests under the
      // first block go in front of them.
      insertNodes(first.children ?? [], edit.id, null);
      insertNodes(rest, parentId, edit.id);
      continue;
    }

    if (edit.afterId !== undefined) {
      if (!parentOf.has(edit.afterId)) {
        return {
          error: `Block ${edit.afterId} is not in this document — re-read it for current ids`,
        };
      }
      insertNodes(edit.blocks, parentOf.get(edit.afterId)!, edit.afterId);
      continue;
    }
    const top = siblingsOf(null);
    const afterId =
      edit.position === 'start' ? null : (top[top.length - 1] ?? null);
    insertNodes(edit.blocks, null, afterId);
  }

  return { ops };
}
