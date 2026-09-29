import {
  applyBlockOps,
  buildTree,
  flattenTree,
  type BlockNode,
  type BlockRow,
} from './block-tree';
import { planMarkdownEdits, type MarkdownEdit } from './markdown-edits';

const para = (id: string, children: BlockNode[] = []): BlockNode => ({
  id,
  type: 'paragraph',
  props: {},
  content: [{ type: 'text', text: id, styles: {} }],
  children,
});

/** Plans, applies, and returns the resulting ids with nesting as "p>c". */
function run(rows: BlockRow[], edits: MarkdownEdit[]) {
  const plan = planMarkdownEdits(rows, edits);
  if ('error' in plan) return plan;
  const result = applyBlockOps(rows, plan.ops, 2);
  if ('conflicts' in result) return result;
  const gone = new Set(result.deletes);
  const written = new Set(result.upserts.map((r) => r.id));
  const after = [
    ...rows.filter((r) => !gone.has(r.id) && !written.has(r.id)),
    ...result.upserts,
  ];
  const out: string[] = [];
  const walk = (nodes: BlockNode[], prefix: string) => {
    for (const n of nodes) {
      out.push(prefix + n.id);
      walk(n.children ?? [], `${prefix}${n.id}>`);
    }
  };
  walk(buildTree(after), '');
  return { order: out, result };
}

describe('planMarkdownEdits', () => {
  const doc = () => flattenTree([para('a', [para('a1')]), para('b')], 1);

  it('replaces a block in place and keeps its children', () => {
    const out = run(doc(), [
      { op: 'replace', id: 'a', expectedVersion: 1, blocks: [para('new')] },
    ]);
    expect(out).toMatchObject({ order: ['a', 'a>a1', 'b'] });
    if ('order' in out) {
      const a = out.result.upserts.find((r) => r.id === 'a')!;
      expect(a.content).toEqual(para('new').content);
    }
  });

  it('puts extra replacement blocks right after the replaced one', () => {
    const out = run(doc(), [
      {
        op: 'replace',
        id: 'a',
        expectedVersion: 1,
        blocks: [para('x'), para('y')],
      },
    ]);
    expect(out).toMatchObject({ order: ['a', 'a>a1', 'y', 'b'] });
  });

  it('inserts after a block, at the start, and at the end', () => {
    const out = run(doc(), [
      { op: 'insert', afterId: 'a1', blocks: [para('n1')] },
      { op: 'insert', position: 'start', blocks: [para('s')] },
      { op: 'insert', blocks: [para('e1'), para('e2', [para('e2c')])] },
      { op: 'insert', position: 'end', blocks: [para('e3')] },
    ]);
    expect(out).toMatchObject({
      order: ['s', 'a', 'a>a1', 'a>n1', 'b', 'e1', 'e2', 'e2>e2c', 'e3'],
    });
  });

  it('deletes a block with its children', () => {
    const out = run(doc(), [{ op: 'delete', id: 'a', expectedVersion: 1 }]);
    expect(out).toMatchObject({ order: ['b'] });
  });

  it('lets a later insert see an earlier delete', () => {
    const out = run(doc(), [
      { op: 'delete', id: 'b', expectedVersion: 1 },
      { op: 'insert', blocks: [para('z')] },
    ]);
    expect(out).toMatchObject({ order: ['a', 'a>a1', 'z'] });
  });

  it('reports a stale block as a conflict, not an error', () => {
    const out = run(doc(), [
      { op: 'replace', id: 'b', expectedVersion: 7, blocks: [para('q')] },
    ]);
    expect(out).toEqual({
      conflicts: [{ id: 'b', reason: 'changed since you loaded it' }],
    });
  });

  it('reports a block that is gone as a conflict', () => {
    const out = run(doc(), [
      { op: 'replace', id: 'gone', expectedVersion: 1, blocks: [para('q')] },
    ]);
    expect(out).toEqual({
      conflicts: [{ id: 'gone', reason: 'deleted since you loaded it' }],
    });
  });

  it('refuses empty markdown and an unknown afterId as errors', () => {
    expect(
      planMarkdownEdits(doc(), [
        { op: 'replace', id: 'a', expectedVersion: 1, blocks: [] },
      ]),
    ).toHaveProperty('error');
    expect(
      planMarkdownEdits(doc(), [
        { op: 'insert', afterId: 'nope', blocks: [para('q')] },
      ]),
    ).toHaveProperty('error');
  });
});
