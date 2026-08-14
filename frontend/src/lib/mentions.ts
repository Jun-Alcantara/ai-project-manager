/**
 * How the AI is addressed in a task comment. Deliberately narrow — `@ai` and
 * nothing else — so a comment can talk *about* AI without summoning it, and so
 * an email address can't trigger a run. Mirrors the server's copy, which is
 * the one that actually decides whether the AI answers.
 */
const MENTION_PATTERN = /(?:^|[^\w@/])@ai\b/i;

export function mentionsAi(content: string): boolean {
  return MENTION_PATTERN.test(content);
}
