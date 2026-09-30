import type { BlockNode } from './block-tree';
import {
  buildOutline,
  flattenNodes,
  plainText,
  searchBlocks,
  sectionBlockIds,
} from './document-tools';

const text = (t: string, styles: Record<string, unknown> = {}) => ({
  type: 'text',
  text: t,
  styles,
});

const para = (
  id: string,
  t: string,
  children: BlockNode[] = [],
): BlockNode => ({
  id,
  type: 'paragraph',
  props: {},
  content: [text(t)],
  children,
});

const heading = (id: string, level: number | undefined, t: string) => ({
  id,
  type: 'heading',
  props: level === undefined ? {} : { level },
  content: [text(t)],
  children: [],
});

describe('plainText', () => {
  it('joins styled text and link text', () => {
    const node: BlockNode = {
      id: 'p',
      type: 'paragraph',
      content: [
        text('Hello ', { bold: true }),
        text('world', { italic: true }),
        text(', see '),
        {
          type: 'link',
          href: 'https://example.com',
          content: [text('the '), text('docs', { bold: true })],
        },
        text('.'),
      ],
    };
    expect(plainText(node)).toBe('Hello world, see the docs.');
  });

  it('reads tables with bare cells and with tableCell wrappers', () => {
    const node: BlockNode = {
      id: 't',
      type: 'table',
      content: {
        type: 'tableContent',
        rows: [
          { cells: [[text('Name')], [text('Role')]] },
          {
            cells: [
              {
                type: 'tableCell',
                content: [text('Ana')],
                props: { colspan: 1 },
              },
              {
                type: 'tableCell',
                content: [{ type: 'link', href: 'x', content: [text('Lead')] }],
                props: {},
              },
            ],
          },
        ],
      },
    };
    expect(plainText(node)).toBe('Name | Role\nAna | Lead');
  });

  it('reads name and caption of media blocks, once when equal', () => {
    expect(
      plainText({
        id: 'i',
        type: 'image',
        props: { url: 'u', name: 'chart.png', caption: 'Q3 revenue' },
      }),
    ).toBe('chart.png Q3 revenue');
    expect(
      plainText({
        id: 'f',
        type: 'file',
        props: { name: 'spec.pdf', caption: 'spec.pdf' },
      }),
    ).toBe('spec.pdf');
    expect(plainText({ id: 'v', type: 'video', props: { caption: '' } })).toBe(
      '',
    );
  });

  it('ignores name/caption props on non-media blocks', () => {
    expect(
      plainText({
        id: 'x',
        type: 'paragraph',
        props: { caption: 'hidden' },
        content: [text('shown')],
      }),
    ).toBe('shown');
  });

  it('never throws on malformed content', () => {
    const bad: unknown[] = [
      null,
      42,
      { foo: 1 },
      [null, 5, { type: 'text' }, { type: 'mention', user: 'u' }],
      { type: 'tableContent', rows: 'nope' },
      { type: 'tableContent', rows: [null, { cells: [7, { type: 'x' }] }] },
      [{ type: 'link', content: 'plain link text' }],
    ];
    for (const content of bad) {
      expect(() =>
        plainText({ id: 'b', type: 'paragraph', content }),
      ).not.toThrow();
    }
    expect(
      plainText({
        id: 'b',
        type: 'paragraph',
        content: [null, { type: 'text', text: 3 }, text('ok')],
      }),
    ).toBe('ok');
    expect(
      plainText({
        id: 'b',
        type: 'table',
        content: { type: 'tableContent', rows: [{ cells: [7, [text('a')]] }] },
      }),
    ).toBe(' | a');
    expect(plainText({ id: 'b', type: 'image', props: null as never })).toBe(
      '',
    );
    expect(plainText({ id: 'b', type: 'paragraph', content: 'raw' })).toBe(
      'raw',
    );
  });
});

describe('flattenNodes', () => {
  it('walks parents before children with depth and parent ids', () => {
    const tree: BlockNode[] = [
      para('a', 'A', [
        para('a1', 'A1', [para('a1x', 'A1x')]),
        para('a2', 'A2'),
      ]),
      para('b', 'B'),
    ];
    expect(
      flattenNodes(tree).map((f) => [f.node.id, f.parentId, f.depth]),
    ).toEqual([
      ['a', null, 0],
      ['a1', 'a', 1],
      ['a1x', 'a1', 2],
      ['a2', 'a', 1],
      ['b', null, 0],
    ]);
  });

  it('skips junk entries and non-array children', () => {
    const tree = [
      null,
      { id: 'a', type: 'paragraph', children: 'nope' },
      7,
    ] as unknown as BlockNode[];
    expect(flattenNodes(tree).map((f) => f.node.id)).toEqual(['a']);
    expect(flattenNodes(undefined as never)).toEqual([]);
  });
});

/**
 *   intro, intro2            (leading)
 *   # H1a
 *     p1 (with nested child p1c)
 *     ## H2a
 *       p2
 *     ## H2b
 *       p3
 *   # H1b
 *     p4
 */
const outlineTree = (): BlockNode[] => [
  para('intro', 'Intro'),
  para('intro2', 'More intro'),
  heading('h1a', undefined, 'Chapter One'),
  para('p1', 'First para', [para('p1c', 'Nested child')]),
  heading('h2a', 2, 'Section A'),
  para('p2', 'Alpha body'),
  heading('h2b', 2, 'Section B'),
  para('p3', 'Beta body'),
  heading('h1b', 1, 'Chapter Two'),
  para('p4', 'Last body'),
];

describe('buildOutline', () => {
  it('counts sections through nested heading levels', () => {
    expect(buildOutline(outlineTree())).toEqual({
      totalBlocks: 11,
      leadingBlocks: 2,
      headings: [
        { id: 'h1a', level: 1, text: 'Chapter One', blockCount: 6 },
        { id: 'h2a', level: 2, text: 'Section A', blockCount: 1 },
        { id: 'h2b', level: 2, text: 'Section B', blockCount: 1 },
        { id: 'h1b', level: 1, text: 'Chapter Two', blockCount: 1 },
      ],
    });
  });

  it('finds headings nested under other blocks', () => {
    const tree: BlockNode[] = [
      para('p', 'x', [heading('nested', 3, 'Deep')]),
      para('q', 'y'),
    ];
    expect(buildOutline(tree)).toEqual({
      totalBlocks: 3,
      leadingBlocks: 1,
      headings: [{ id: 'nested', level: 3, text: 'Deep', blockCount: 1 }],
    });
  });

  it('treats a bad level as 1', () => {
    const tree: BlockNode[] = [
      heading('a', 2, 'Two'),
      para('x', 'x'),
      heading('b', 9, 'Bad'),
      para('y', 'y'),
    ];
    const { headings } = buildOutline(tree);
    expect(headings.map((h) => [h.id, h.level, h.blockCount])).toEqual([
      ['a', 2, 1],
      ['b', 1, 1],
    ]);
  });

  it('counts everything as leading when there are no headings', () => {
    expect(buildOutline([para('a', 'a'), para('b', 'b')])).toEqual({
      totalBlocks: 2,
      leadingBlocks: 2,
      headings: [],
    });
    expect(buildOutline([])).toEqual({
      totalBlocks: 0,
      leadingBlocks: 0,
      headings: [],
    });
  });
});

describe('sectionBlockIds', () => {
  it('takes an h1 section through its h2s', () => {
    expect(sectionBlockIds(outlineTree(), 'h1a')).toEqual([
      'h1a',
      'p1',
      'p1c',
      'h2a',
      'p2',
      'h2b',
      'p3',
    ]);
  });

  it('stops an h2 section at the next h2', () => {
    expect(sectionBlockIds(outlineTree(), 'h2a')).toEqual(['h2a', 'p2']);
    expect(sectionBlockIds(outlineTree(), 'h2b')).toEqual(['h2b', 'p3']);
    expect(sectionBlockIds(outlineTree(), 'h1b')).toEqual(['h1b', 'p4']);
  });

  it('matches blockCount for every heading', () => {
    const tree = outlineTree();
    for (const h of buildOutline(tree).headings) {
      expect(sectionBlockIds(tree, h.id)).toHaveLength(h.blockCount + 1);
    }
  });

  it('returns null for a non-heading or missing id', () => {
    expect(sectionBlockIds(outlineTree(), 'p1')).toBeNull();
    expect(sectionBlockIds(outlineTree(), 'nope')).toBeNull();
  });
});

describe('searchBlocks', () => {
  it('matches case- and whitespace-insensitively', () => {
    const tree: BlockNode[] = [
      para('a', 'The  Quick\n brown fox'),
      para('b', 'nothing here'),
    ];
    expect(
      searchBlocks(tree, '  quick   BROWN ', 10).hits.map((h) => h.id),
    ).toEqual(['a']);
  });

  it('attributes hits to the nearest preceding heading, not themselves', () => {
    const { hits } = searchBlocks(outlineTree(), 'a', 50);
    const byId = Object.fromEntries(hits.map((h) => [h.id, h.heading]));
    expect(byId.h1a).toBeNull();
    expect(byId.p1).toEqual({ id: 'h1a', text: 'Chapter One' });
    expect(byId.h2a).toEqual({ id: 'h1a', text: 'Chapter One' });
    expect(byId.p2).toEqual({ id: 'h2a', text: 'Section A' });
    expect(byId.h1b).toEqual({ id: 'h2b', text: 'Section B' });
    expect(byId.p4).toEqual({ id: 'h1b', text: 'Chapter Two' });
    // In document order.
    const flatOrder = flattenNodes(outlineTree()).map((f) => f.node.id);
    const ids = hits.map((h) => h.id);
    expect(ids).toEqual(flatOrder.filter((id) => ids.includes(id)));
  });

  it('gives neighbour text, cut to 120 chars, null at the edges', () => {
    const long = 'x'.repeat(130);
    const exact = 'y'.repeat(120);
    const tree: BlockNode[] = [
      para('first', 'needle one'),
      para('mid1', long),
      para('mid', 'needle two'),
      para('last', exact),
      para('end', 'needle three'),
    ];
    const { hits } = searchBlocks(tree, 'needle', 10);
    expect(hits).toEqual([
      {
        id: 'first',
        heading: null,
        before: null,
        after: 'x'.repeat(120) + '…',
      },
      { id: 'mid', heading: null, before: 'x'.repeat(120) + '…', after: exact },
      { id: 'end', heading: null, before: exact, after: null },
    ]);
  });

  it('uses nested blocks as neighbours in flattened order', () => {
    const tree: BlockNode[] = [
      para('a', 'parent', [para('c', 'target child')]),
      para('b', 'after'),
    ];
    expect(searchBlocks(tree, 'target', 5).hits[0]).toMatchObject({
      before: 'parent',
      after: 'after',
    });
  });

  it('stops at limit and reports truncation', () => {
    const tree = [1, 2, 3, 4].map((n) => para(`p${n}`, `match ${n}`));
    expect(searchBlocks(tree, 'match', 2)).toMatchObject({
      hits: [{ id: 'p1' }, { id: 'p2' }],
      truncated: true,
    });
    expect(searchBlocks(tree, 'match', 4).truncated).toBe(false);
    expect(searchBlocks(tree, 'match', 0)).toEqual({
      hits: [],
      truncated: true,
    });
  });

  it('finds text in tables and media captions', () => {
    const tree: BlockNode[] = [
      {
        id: 't',
        type: 'table',
        content: {
          type: 'tableContent',
          rows: [{ cells: [[text('Budget')], [text('2026')]] }],
        },
      },
      { id: 'i', type: 'image', props: { caption: 'Budget chart' } },
    ];
    expect(searchBlocks(tree, 'budget', 5).hits.map((h) => h.id)).toEqual([
      't',
      'i',
    ]);
  });

  it('returns nothing for an empty or whitespace query', () => {
    const tree = outlineTree();
    expect(searchBlocks(tree, '', 10)).toEqual({ hits: [], truncated: false });
    expect(searchBlocks(tree, '  \n\t ', 10)).toEqual({
      hits: [],
      truncated: false,
    });
  });
});
