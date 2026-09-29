/**
 * Pure helpers that let an agent find its way around a long document without
 * reading all of it: the text of a block, an outline of its headings, the
 * blocks under one heading, and a plain text search. No database here, so all
 * of it is unit-testable.
 *
 * Block content comes from the editor and from agents, so none of it is
 * trusted to have the shape BlockNote documents: anything unrecognised adds
 * no text rather than throwing.
 */
import type { BlockNode } from './block-tree';

/** Blocks whose visible text lives in props, not content. */
const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'file']);

/** How much of a neighbouring block a search hit carries for context. */
const SNIPPET_LENGTH = 120;

/**
 * Visible text of one block, children excluded: inline text (link text
 * included), table cell text (cells joined with ' | ', rows with '\n'), and
 * caption/name props for media.
 */
export function plainText(node: BlockNode): string {
  const content: unknown = node?.content;
  const parts: string[] = [];
  const text = isRecord(content) ? tableText(content) : inlineText(content);
  if (text) parts.push(text);
  if (MEDIA_TYPES.has(node?.type) && isRecord(node.props)) {
    // A file block shows its name, and a caption under it; the two are often
    // the same string when the uploader never set a caption.
    for (const key of ['name', 'caption']) {
      const value = node.props[key];
      if (typeof value === 'string' && value && !parts.includes(value)) {
        parts.push(value);
      }
    }
  }
  return parts.join(' ');
}

export interface FlatBlock {
  node: BlockNode;
  parentId: string | null;
  depth: number;
}

/**
 * Every block in document order, parents before their children; depth 0 =
 * top level. This is the order a reader meets blocks in, which is what
 * "before", "after" and "under a heading" mean everywhere below.
 */
export function flattenNodes(tree: BlockNode[]): FlatBlock[] {
  const flat: FlatBlock[] = [];
  const walk = (nodes: unknown, parentId: string | null, depth: number) => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes as unknown[]) {
      if (!isRecord(node)) continue;
      const block = node as unknown as BlockNode;
      flat.push({ node: block, parentId, depth });
      walk(block.children, block.id ?? null, depth + 1);
    }
  };
  walk(tree, null, 0);
  return flat;
}

export interface OutlineHeading {
  id: string;
  level: number;
  text: string;
  blockCount: number;
}

/**
 * Headings anywhere in the tree, in document order. blockCount = how many
 * blocks (descendants included) follow the heading in flattened order before
 * the next heading whose level <= this one's (or the end).
 * leadingBlocks = blocks before the first heading. totalBlocks = all blocks.
 *
 * The counts tell an agent how big each section is before it asks for one,
 * so it can pick the part worth reading.
 */
export function buildOutline(tree: BlockNode[]): {
  totalBlocks: number;
  leadingBlocks: number;
  headings: OutlineHeading[];
} {
  const flat = flattenNodes(tree);
  const headings: OutlineHeading[] = [];
  let leadingBlocks = flat.length;
  flat.forEach((entry, index) => {
    if (!isHeading(entry.node)) return;
    if (headings.length === 0) leadingBlocks = index;
    headings.push({
      id: entry.node.id,
      level: headingLevel(entry.node),
      text: plainText(entry.node),
      blockCount: sectionEnd(flat, index) - index - 1,
    });
  });
  return { totalBlocks: flat.length, leadingBlocks, headings };
}

/**
 * The heading's id followed by the ids blockCount would count, in document
 * order; null if headingId is missing or not a heading.
 */
export function sectionBlockIds(
  tree: BlockNode[],
  headingId: string,
): string[] | null {
  const flat = flattenNodes(tree);
  const index = flat.findIndex((entry) => entry.node.id === headingId);
  if (index < 0 || !isHeading(flat[index].node)) return null;
  return flat
    .slice(index, sectionEnd(flat, index))
    .map((entry) => entry.node.id);
}

export interface SearchHit {
  id: string;
  heading: { id: string; text: string } | null;
  before: string | null;
  after: string | null;
}

/**
 * Case-insensitive substring match of the query against each block's
 * plainText, both sides whitespace-collapsed and trimmed. heading = nearest
 * preceding heading in flattened order (not the block itself), null if none.
 * before/after = plainText of the previous/next block in flattened order, cut
 * to 120 chars with a trailing '…' when cut; null at the edges.
 * Returns hits in document order, at most `limit`; truncated = there were
 * more. An empty/whitespace query returns no hits.
 *
 * Whitespace is collapsed because an agent's query rarely matches the line
 * breaks and double spaces a person typed.
 */
export function searchBlocks(
  tree: BlockNode[],
  query: string,
  limit: number,
): { hits: SearchHit[]; truncated: boolean } {
  const needle = normalize(typeof query === 'string' ? query : '');
  if (!needle) return { hits: [], truncated: false };

  const flat = flattenNodes(tree);
  const texts = flat.map((entry) => plainText(entry.node));
  const max = Math.max(0, Math.floor(Number.isFinite(limit) ? limit : 0));
  const hits: SearchHit[] = [];
  let truncated = false;
  let heading: { id: string; text: string } | null = null;

  for (let i = 0; i < flat.length; i++) {
    const node = flat[i].node;
    if (normalize(texts[i]).includes(needle)) {
      if (hits.length >= max) {
        truncated = true;
        break;
      }
      hits.push({
        id: node.id,
        heading,
        before: i > 0 ? snippet(texts[i - 1]) : null,
        after: i < flat.length - 1 ? snippet(texts[i + 1]) : null,
      });
    }
    // Set after the match check, so a heading is never its own section.
    if (isHeading(node)) heading = { id: node.id, text: texts[i] };
  }
  return { hits, truncated };
}

/**
 * Index just past the section that the heading at `index` opens: the next
 * heading at the same level or higher, or the end.
 */
function sectionEnd(flat: FlatBlock[], index: number): number {
  const level = headingLevel(flat[index].node);
  for (let j = index + 1; j < flat.length; j++) {
    const node = flat[j].node;
    if (isHeading(node) && headingLevel(node) <= level) return j;
  }
  return flat.length;
}

function isHeading(node: BlockNode): boolean {
  return node?.type === 'heading';
}

/** BlockNote leaves the level out for an h1, so anything unusable is 1. */
function headingLevel(node: BlockNode): number {
  const level = isRecord(node.props) ? node.props.level : undefined;
  return typeof level === 'number' &&
    Number.isInteger(level) &&
    level >= 1 &&
    level <= 6
    ? level
    : 1;
}

/**
 * Text of an inline content array. A bare string is accepted too, since that
 * is what BlockNote's partial blocks allow an agent to send.
 */
function inlineText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  let text = '';
  for (const item of content as unknown[]) {
    if (typeof item === 'string') {
      text += item;
    } else if (isRecord(item)) {
      if (item.type === 'text' && typeof item.text === 'string') {
        text += item.text;
      } else if (item.type === 'link') {
        text += inlineText(item.content);
      }
    }
  }
  return text;
}

/** Text of a table's content; anything that is not tableContent adds none. */
function tableText(content: Record<string, unknown>): string {
  if (content.type !== 'tableContent' || !Array.isArray(content.rows)) {
    return '';
  }
  return (content.rows as unknown[])
    .map((row) => {
      if (!isRecord(row) || !Array.isArray(row.cells)) return '';
      return (row.cells as unknown[])
        .map((cell) =>
          // Older BlockNote tables hold each cell as a bare inline array;
          // newer ones wrap it in a tableCell carrying its own props.
          Array.isArray(cell)
            ? inlineText(cell)
            : isRecord(cell) && cell.type === 'tableCell'
              ? inlineText(cell.content)
              : '',
        )
        .join(' | ');
    })
    .join('\n');
}

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Cut by code points so an emoji is never split in half. */
function snippet(text: string): string {
  const chars = Array.from(text);
  return chars.length > SNIPPET_LENGTH
    ? chars.slice(0, SNIPPET_LENGTH).join('') + '…'
    : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
