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

/**
 * A ticket mentioned with `#`, stored as a link to the card itself:
 * `[#UNITY-002](/projects/<id>/kanban/<id>?taskId=<id>)`.
 *
 * A real path rather than the `#mention-<uuid>` fragment a person gets, and
 * the difference is deliberate. A person mention is an address — there is
 * nowhere to go, so it renders as an inert chip. A ticket mention is a
 * reference to something that has a page, and the point of writing one is to
 * be able to open it. Storing the route means the link works untouched
 * wherever the markdown ends up: the editor, a rendered comment, the AI
 * reading the body, a document exported as plain markdown.
 *
 * It also passes BlockNote's href check for free — a leading `/` is a
 * non-letter, which is what that validator lets through.
 */
const TASK_MENTION_HREF_PATTERN =
  /^\/projects\/[0-9a-f-]{36}\/kanban\/[0-9a-f-]{36}\?taskId=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** Where a ticket mention points. */
export function taskMentionHref(
  projectId: string,
  boardId: string,
  taskId: string,
): string {
  return `/projects/${projectId}/kanban/${boardId}?taskId=${taskId}`;
}

/** The task id inside a ticket-mention href, or null for an ordinary link. */
export function taskIdFromMentionHref(href: string): string | null {
  const match = TASK_MENTION_HREF_PATTERN.exec(href);
  return match ? match[1] : null;
}

/**
 * How a mentioned ticket reads inline: its reference when it has one, its
 * title when it does not.
 *
 * The reference is the handle people already quote in branches and standups,
 * and it keeps the sentence around it readable — a full title inlined mid-
 * paragraph reads as a quotation rather than a reference. A task old enough to
 * predate references has nothing else to go by, so it falls back to the title.
 */
export function taskMentionLabel(task: {
  reference: string | null;
  title: string;
}): string {
  return `#${task.reference ?? task.title}`;
}
