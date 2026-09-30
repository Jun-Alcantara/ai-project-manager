import {
  applyBlockOps,
  buildTree,
  flattenTree,
  opsForTree,
  type ApplyResult,
  type BlockNode,
  type BlockOp,
  type BlockRow,
  type UpsertBlockOp,
} from './block-tree';

const para = (id: string, text: string, children: BlockNode[] = []) => ({
  id,
  type: 'paragraph',
  props: {},
  content: [{ type: 'text', text, styles: {} }],
  children,
});

/** Ids in document order, nesting shown as "parent>child". */
function shape(rows: BlockRow[]): string[] {
  const out: string[] = [];
  const walk = (nodes: BlockNode[], prefix: string) => {
    for (const node of nodes) {
      out.push(prefix + node.id);
      walk(node.children ?? [], `${prefix}${node.id}>`);
    }
  };
  walk(buildTree(rows), '');
  return out;
}

/** Applies ops and returns the rows as they would be stored afterwards. */
function applied(rows: BlockRow[], ops: BlockOp[], version = 2): BlockRow[] {
  const result = applyBlockOps(rows, ops, version);
  if ('conflicts' in result) {
    throw new Error(JSON.stringify(result.conflicts));
  }
  return merge(rows, result);
}

function merge(rows: BlockRow[], result: ApplyResult): BlockRow[] {
  const gone = new Set(result.deletes);
  const written = new Set(result.upserts.map((r) => r.id));
  return [
    ...rows.filter((r) => !gone.has(r.id) && !written.has(r.id)),
    ...result.upserts,
  ];
}

const upsert = (
  id: string,
  afterId: string | null,
  parentId: string | null = null,
  expectedVersion: number | null = null,
): UpsertBlockOp => ({
  op: 'upsert',
  id,
  parentId,
  afterId,
  type: 'paragraph',
  props: {},
  content: [],
  expectedVersion,
});

describe('flattenTree / buildTree', () => {
  it('round-trips a nested tree', () => {
    const tree = [para('a', 'A', [para('a1', 'A1')]), para('b', 'B')];
    const rows = flattenTree(tree, 1);
    expect(rows.map((r) => [r.id, r.parentId])).toEqual([
      ['a', null],
      ['a1', 'a'],
      ['b', null],
    ]);
    expect(buildTree(rows)).toEqual(tree);
  });

  it('leaves content off a block that holds none', () => {
    const rows = flattenTree([{ id: 'img', type: 'image', props: {} }], 1);
    expect(rows[0].content).toBeNull();
    expect(buildTree(rows)[0]).not.toHaveProperty('content');
  });

  it('gives a repeated or missing id a fresh one', () => {
    const rows = flattenTree(
      [para('a', 'one'), para('a', 'two'), { type: 'paragraph' } as BlockNode],
      1,
    );
    expect(new Set(rows.map((r) => r.id)).size).toBe(3);
    expect(rows[0].id).toBe('a');
  });
});

describe('applyBlockOps', () => {
  const base = () =>
    flattenTree([para('a', 'A'), para('b', 'B'), para('c', 'C')], 1);

  it('inserts a new block between two others without touching them', () => {
    const result = applyBlockOps(base(), [upsert('x', 'a')], 2);
    if ('conflicts' in result) throw new Error('unexpected conflict');
    expect(result.upserts.map((r) => r.id)).toEqual(['x']);
    expect(shape(merge(base(), result))).toEqual(['a', 'x', 'b', 'c']);
  });

  it('inserts at the very start', () => {
    expect(shape(applied(base(), [upsert('x', null)]))).toEqual([
      'x',
      'a',
      'b',
      'c',
    ]);
  });

  it('edits a block in place and stamps it with the new version', () => {
    const rows = applied(base(), [
      { ...upsert('b', 'a', null, 1), content: [{ type: 'text', text: 'B!' }] },
    ]);
    const b = rows.find((r) => r.id === 'b')!;
    expect(b.version).toBe(2);
    expect(b.content).toEqual([{ type: 'text', text: 'B!' }]);
    expect(shape(rows)).toEqual(['a', 'b', 'c']);
  });

  it('reorders when ops come in document order', () => {
    // a, b, c  ->  c, a, b
    const rows = applied(base(), [
      upsert('c', null, null, 1),
      upsert('a', 'c', null, 1),
    ]);
    expect(shape(rows)).toEqual(['c', 'a', 'b']);
  });

  it('nests a block under another', () => {
    const rows = applied(base(), [upsert('b', null, 'a', 1)]);
    expect(shape(rows)).toEqual(['a', 'a>b', 'c']);
  });

  it('deletes a block and everything under it', () => {
    const rows = flattenTree(
      [para('a', 'A', [para('a1', 'A1')]), para('b', 'B')],
      1,
    );
    const result = applyBlockOps(
      rows,
      [{ op: 'delete', id: 'a', expectedVersion: 1 }],
      2,
    );
    if ('conflicts' in result) throw new Error('unexpected conflict');
    expect(result.deletes.sort()).toEqual(['a', 'a1']);
  });

  it('keeps a child that is moved out of a block deleted in the same save', () => {
    const rows = flattenTree(
      [para('a', 'A', [para('a1', 'A1')]), para('b', 'B')],
      1,
    );
    const after = applied(rows, [
      upsert('a1', 'b', null, 1),
      { op: 'delete', id: 'a', expectedVersion: 1 },
    ]);
    expect(shape(after)).toEqual(['b', 'a1']);
  });

  it('treats deleting an already-deleted block as done', () => {
    const result = applyBlockOps(
      base(),
      [{ op: 'delete', id: 'gone', expectedVersion: 1 }],
      2,
    );
    expect(result).toEqual({ upserts: [], deletes: [], kinds: {} });
  });

  it('refuses the whole save when one block is stale', () => {
    const rows = base();
    rows[1].version = 5; // someone else saved b since
    const result = applyBlockOps(
      rows,
      [upsert('x', 'a'), upsert('b', 'a', null, 1)],
      6,
    );
    expect(result).toEqual({
      conflicts: [{ id: 'b', reason: 'changed since you loaded it' }],
    });
  });

  it('refuses an edit to a block someone else deleted', () => {
    const result = applyBlockOps(base(), [upsert('zzz', 'a', null, 1)], 2);
    expect(result).toEqual({
      conflicts: [{ id: 'zzz', reason: 'deleted since you loaded it' }],
    });
  });

  it('refuses nesting a block inside its own child', () => {
    const rows = flattenTree([para('a', 'A', [para('a1', 'A1')])], 1);
    const result = applyBlockOps(rows, [upsert('a', null, 'a1', 1)], 2);
    expect('conflicts' in result).toBe(true);
  });

  it('refuses placing after a block that is not a sibling', () => {
    const result = applyBlockOps(base(), [upsert('x', 'a', 'b')], 2);
    expect('conflicts' in result).toBe(true);
  });

  it('renumbers siblings once the gap is too small to split', () => {
    let rows = base();
    // Keep inserting right after "a": each one halves the gap before "b".
    let prev = 'a';
    for (let i = 0; i < 60; i++) {
      rows = applied(rows, [upsert(`n${i}`, prev)], i + 2);
      prev = `n${i}`;
    }
    const order = shape(rows);
    expect(order[0]).toBe('a');
    expect(order.slice(1, 61)).toEqual(
      Array.from({ length: 60 }, (_, i) => `n${i}`),
    );
    expect(order.slice(61)).toEqual(['b', 'c']);
    // Renumbering moves positions only; nobody's version is bumped by it.
    expect(rows.find((r) => r.id === 'b')!.version).toBe(1);
  });

  it('labels each upsert as created, edited or moved', () => {
    const result = applyBlockOps(
      base(),
      [
        upsert('x', null),
        {
          ...upsert('a', 'x', null, 1),
          content: [{ type: 'text', text: '!' }],
        },
        { ...upsert('c', 'a', null, 1), content: para('c', 'C').content },
      ],
      2,
    );
    if ('conflicts' in result) throw new Error('unexpected conflict');
    expect(result.kinds).toEqual({ x: 'created', a: 'edited', c: 'moved' });
  });

  it('skips a block re-sent unchanged in its own place', () => {
    // The editor re-sends "b" when a block is inserted before it, because
    // its previous sibling changed. It needs no write and no new version.
    const b = para('b', 'B');
    const result = applyBlockOps(
      base(),
      [upsert('x', 'a'), { ...upsert('b', 'x', null, 1), content: b.content }],
      2,
    );
    if ('conflicts' in result) throw new Error('unexpected conflict');
    expect(result.upserts.map((r) => r.id)).toEqual(['x']);
  });

  it('compares content regardless of key order', () => {
    const rows = flattenTree(
      [{ id: 'a', type: 'paragraph', props: { a: 1, b: 2 }, content: [] }],
      1,
    );
    const result = applyBlockOps(
      rows,
      [{ ...upsert('a', null, null, 1), props: { b: 2, a: 1 } }],
      2,
    );
    expect(result).toEqual({ upserts: [], deletes: [], kinds: {} });
  });
});

describe('opsForTree', () => {
  it('replaces a whole body touching only what changed', () => {
    const rows = flattenTree(
      [para('a', 'A', [para('a1', 'A1')]), para('b', 'B'), para('c', 'C')],
      1,
    );
    const target = [para('a', 'A', [para('a1', 'A1!')]), para('c', 'C')];
    const result = applyBlockOps(rows, opsForTree(target, rows), 2);
    if ('conflicts' in result) throw new Error('unexpected conflict');
    expect(result.kinds).toEqual({ a1: 'edited' });
    expect(result.deletes).toEqual(['b']);
    expect(shape(merge(rows, result))).toEqual(['a', 'a>a1', 'c']);
  });

  it('builds a document from nothing in order', () => {
    const tree = [para('a', 'A', [para('a1', 'A1')]), para('b', 'B')];
    expect(shape(applied([], opsForTree(tree, []), 1))).toEqual([
      'a',
      'a>a1',
      'b',
    ]);
  });
});
