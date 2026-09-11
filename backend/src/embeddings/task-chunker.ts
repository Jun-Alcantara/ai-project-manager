import { createHash } from 'crypto';
import { EmbeddingSourceType } from '../entities';

export interface ChunkDraft {
  sourceType: EmbeddingSourceType;
  sourceId: string | null;
  chunkIndex: number;
  heading: string | null;
  /** The passage as written — what a search result hands back. */
  content: string;
  /** What actually gets embedded: the passage plus its ticket identity. */
  embedText: string;
}

export interface ChunkableTask {
  reference: string | null;
  title: string;
  description: string | null;
  technicalNotes: string | null;
  acceptanceCriteria: string | null;
}

export interface ChunkableComment {
  id: string;
  content: string;
  createdAt: Date;
}

/**
 * Target size for a chunk. Small enough that a hit points at a specific idea
 * rather than a whole section, large enough to keep a thought intact.
 */
const TARGET_CHARS = 1200;

/**
 * Hard ceiling. gemini-embedding-001 accepts 2048 tokens (~8000 chars); 6000
 * leaves room for the identity prefix without risking a truncated request.
 */
const MAX_CHARS = 6000;

/** A pathological ticket should not be able to fire hundreds of API requests. */
const MAX_CHUNKS = 100;

/** How much of the description rides along in the identity chunk. */
const SUMMARY_CHARS = 500;

/**
 * Cut a ticket into the passages that get embedded.
 *
 * The one rule that matters: every chunk is embedded with a ticket-identity
 * prefix. A bullet reading "use Redis for this" is a near-useless vector on its
 * own; prefixed with "APRAS-042 — Add response caching › Approach" it is
 * findable. The prefix is not stored in `content`, so results still read as the
 * author wrote them.
 */
export function buildChunks(
  task: ChunkableTask,
  comments: ChunkableComment[],
): ChunkDraft[] {
  const label = task.reference ? `${task.reference} — ${task.title}` : task.title;
  const chunks: ChunkDraft[] = [];

  const push = (draft: Omit<ChunkDraft, 'embedText'>, heading: string | null) => {
    if (chunks.length >= MAX_CHUNKS) return;
    if (!draft.content.trim()) return;
    const path = heading ? `${label} › ${heading}` : label;
    chunks.push({ ...draft, embedText: `${path}\n\n${draft.content}` });
  };

  // The "what is this ticket about" vector: identity plus enough of the
  // description to be more than a restated title.
  const summary = collapse(task.description ?? '').slice(0, SUMMARY_CHARS);
  push(
    {
      sourceType: 'title',
      sourceId: null,
      chunkIndex: 0,
      heading: null,
      content: summary ? `${label}\n\n${summary}` : label,
    },
    null,
  );

  for (const section of splitMarkdown(task.description)) {
    push(
      {
        sourceType: 'description',
        sourceId: null,
        chunkIndex: chunks.length,
        heading: section.heading,
        content: section.content,
      },
      section.heading,
    );
  }

  for (const section of splitMarkdown(task.technicalNotes)) {
    push(
      {
        sourceType: 'technical_notes',
        sourceId: null,
        chunkIndex: chunks.length,
        heading: section.heading,
        content: section.content,
      },
      section.heading ? `Technical notes › ${section.heading}` : 'Technical notes',
    );
  }

  for (const section of splitMarkdown(task.acceptanceCriteria)) {
    push(
      {
        sourceType: 'acceptance_criteria',
        sourceId: null,
        chunkIndex: chunks.length,
        heading: section.heading,
        content: section.content,
      },
      section.heading
        ? `Acceptance criteria › ${section.heading}`
        : 'Acceptance criteria',
    );
  }

  for (const comment of comments) {
    const parts = splitLongText(comment.content.trim());
    parts.forEach((part, index) => {
      push(
        {
          sourceType: 'comment',
          sourceId: comment.id,
          chunkIndex: index,
          heading: null,
          content: part,
        },
        'Comment',
      );
    });
  }

  return chunks;
}

/**
 * Fingerprint of everything that gets embedded. Stored at index time and
 * re-derived on read: a mismatch is what marks a ticket stale.
 */
export function hashTaskSource(
  task: ChunkableTask,
  comments: ChunkableComment[],
): string {
  const payload = JSON.stringify([
    task.reference,
    task.title,
    task.description,
    task.technicalNotes,
    comments.map((c) => [c.id, c.content]),
    // Appended, and only when there is something to append: a new element in
    // the middle would change the fingerprint of every ticket ever indexed and
    // mark the whole board stale on deploy. This way only the tickets that
    // actually grow acceptance criteria ask to be re-embedded.
    ...(task.acceptanceCriteria ? [task.acceptanceCriteria] : []),
  ]);
  return sha256(payload);
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

interface Section {
  heading: string | null;
  content: string;
}

/**
 * Split markdown on its headings, then split any section still over budget on
 * paragraph boundaries. Headings are the author's own idea of where one topic
 * ends, so they beat any fixed-width window.
 */
function splitMarkdown(source: string | null): Section[] {
  const text = (source ?? '').trim();
  if (!text) return [];

  const sections: Section[] = [];
  let heading: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    const content = buffer.join('\n').trim();
    buffer = [];
    if (!content) return;
    for (const part of splitLongText(content)) {
      sections.push({ heading, content: part });
    }
  };

  for (const line of text.split('\n')) {
    const match = /^(#{1,3})\s+(.*)$/.exec(line);
    if (match) {
      flush();
      heading = match[2].trim() || null;
      continue;
    }
    buffer.push(line);
  }
  flush();

  return sections;
}

/**
 * Break text that exceeds the target into paragraph-aligned pieces, falling
 * back to a hard cut only for a single paragraph past the ceiling.
 */
function splitLongText(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= TARGET_CHARS) return [trimmed];

  const parts: string[] = [];
  let current = '';

  for (const paragraph of trimmed.split(/\n{2,}/)) {
    const block = paragraph.trim();
    if (!block) continue;

    if (current && current.length + block.length + 2 > TARGET_CHARS) {
      parts.push(current);
      current = '';
    }

    if (block.length > MAX_CHARS) {
      if (current) {
        parts.push(current);
        current = '';
      }
      for (let i = 0; i < block.length; i += MAX_CHARS) {
        parts.push(block.slice(i, i + MAX_CHARS));
      }
      continue;
    }

    current = current ? `${current}\n\n${block}` : block;
  }

  if (current) parts.push(current);
  return parts;
}

/** Flatten markdown to a single line of prose for the summary blurb. */
function collapse(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
