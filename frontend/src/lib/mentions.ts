/**
 * How people and the AI are addressed in a task comment. Mirrors
 * `backend/src/kanban/mentions.ts`, which is the copy that actually decides
 * whether a run happens and who gets notified — these two must not drift.
 *
 * Two shapes, deliberately different:
 *
 * - `@ai` is bare text. It has to be typeable by an agent posting markdown
 *   over MCP, which has no picker to choose from.
 * - A person is `[@Jun Alcantara](#mention-<uuid>)` — a plain markdown link, so
 *   it survives the BlockNote round-trip without a custom inline schema, and
 *   so the id travels with the mention rather than being matched back from a
 *   display name.
 *
 * The `#` is not cosmetic. BlockNote's link mark validates hrefs against a
 * fixed protocol list (http, https, ftp, ftps, mailto, tel, callto, sms, cid,
 * xmpp) or anything starting with a non-letter, and silently blanks the href
 * of everything else — a `mention:` scheme was accepted by the picker and then
 * saved as `[@Name]()`, losing the id entirely. A fragment passes that check,
 * survives markdown, and is inert if it ever is clicked.
 */

/**
 * Deliberately narrow — `@ai` and nothing else — so a comment can talk *about*
 * AI without summoning it, and so an email address can't trigger a run.
 */
const AI_PATTERN = /(?:^|[^\w@/])@ai\b/i;

/** `[@Display Name](#mention-<uuid>)`, with the id captured. */
export const PERSON_MENTION_PATTERN =
  /\[@[^\]]*\]\(#mention-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

/** The href a mention link carries, given who was picked. */
export function mentionHref(userId: string): string {
  return `#mention-${userId}`;
}

/** The id inside a mention href, or null if the link is an ordinary one. */
export function userIdFromMentionHref(href: string): string | null {
  const match = /^#mention-([0-9a-f-]{36})$/i.exec(href);
  return match ? match[1] : null;
}

export function mentionsAi(content: string): boolean {
  // Person mentions are dropped first so a display name can't be read as one.
  return AI_PATTERN.test(content.replace(PERSON_MENTION_PATTERN, " "));
}

/** Every distinct person mentioned, in the order they first appear. */
export function mentionedUserIds(content: string): string[] {
  const ids = new Set<string>();
  for (const match of content.matchAll(PERSON_MENTION_PATTERN)) {
    ids.add(match[1].toLowerCase());
  }
  return [...ids];
}
