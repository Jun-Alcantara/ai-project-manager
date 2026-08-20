/**
 * The one authority on what a mention is. Both the AI trigger and the inbox
 * read this file; `frontend/src/lib/mentions.ts` mirrors it for the composer,
 * but the server's copy is what actually decides whether a run happens and who
 * gets notified.
 *
 * Two shapes, deliberately different:
 *
 * - `@ai` is bare text. It has to be typeable by an agent posting markdown over
 *   MCP, which has no picker to choose from.
 * - A person is `[@Jun Alcantara](#mention-<uuid>)` — a plain markdown link, so
 *   it survives the BlockNote round-trip without a custom inline schema, and so
 *   the id is carried explicitly rather than matched back from a display name.
 *   The `#` is load-bearing: BlockNote's link mark blanks the href of any
 *   scheme it does not recognise, and a fragment is what gets through.
 */

/**
 * Deliberately narrow — `@ai` and nothing else — so a comment can talk *about*
 * AI without summoning it, and so an email address or a handle like `foo@aim`
 * can't trigger a run.
 */
const AI_PATTERN = /(?:^|[^\w@/])@ai\b/i;

/** `[@Display Name](#mention-<uuid>)`, with the id captured. */
const PERSON_PATTERN =
  /\[@[^\]]*\]\(#mention-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

/** Drops person mentions so their display text can't be read as anything else. */
function withoutPersonMentions(content: string): string {
  return content.replace(PERSON_PATTERN, ' ');
}

export function mentionsAi(content: string): boolean {
  return AI_PATTERN.test(withoutPersonMentions(content));
}

/** Every distinct person mentioned, in the order they first appear. */
export function mentionedUserIds(content: string): string[] {
  const ids = new Set<string>();
  for (const match of content.matchAll(PERSON_PATTERN)) {
    ids.add(match[1].toLowerCase());
  }
  return [...ids];
}

/**
 * A one-line plain-text lead-in for the inbox: mention links collapse to the
 * name they show, and the rest of the markdown furniture is stripped so a
 * notice about a comment full of headings still reads as a sentence.
 */
export function toExcerpt(content: string, maxLength = 140): string {
  const text = content
    .replace(PERSON_PATTERN, (full) => full.slice(1, full.indexOf(']')))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[image]')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/```[\s\S]*?```/g, '[code]')
    // List markers before the whitespace collapse, or a bulleted comment
    // reads as "- item - item" once the newlines holding them up are gone.
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_`>#~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}
