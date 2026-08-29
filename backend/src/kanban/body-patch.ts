/**
 * Surgical edits to a task body.
 *
 * `update_task` replaces a whole field, which is the wrong tool for changing
 * one sentence of a spec: a caller that resends the entire description can
 * reword prose nobody asked it to touch, and it overwrites whatever anyone
 * else changed in the meantime. These edits quote the text they replace, so
 * everything they did not quote comes through byte-identical, and a patch
 * lands against whatever the field says right now rather than against the copy
 * the caller happened to read.
 */

/** How much of a `find` is echoed back in results and errors. */
const FIND_PREVIEW_CHARS = 200;

/** Lines either side of an edit in the `context` excerpt. */
const CONTEXT_LINES = 2;

/** A caller sending more than this is rewriting the body, not patching it. */
const MAX_EDITS = 50;

/** Line numbers listed before an ambiguity error starts saying "and N more". */
const MAX_REPORTED_MATCHES = 10;

export interface BodyEdit {
  /** Exact text to replace, as it appears in the stored markdown. */
  find: string;
  /** What it becomes. Empty deletes. */
  replace: string;
}

export interface AppliedEdit {
  /** 1-based, in the order the caller wrote them. */
  index: number;
  /** 1-based line of the replacement, in the *final* text. */
  line: number;
  linesRemoved: number;
  linesAdded: number;
  find: string;
  replace: string;
  /** Whether `find`/`replace` above were cut to FIND_PREVIEW_CHARS. */
  truncated: boolean;
  /** The final text around the edit, with a marker on the changed line. */
  context: string;
}

export interface BodyPatchResult {
  text: string;
  edits: AppliedEdit[];
  before: { lines: number; chars: number };
  after: { lines: number; chars: number };
}

/**
 * A rejected patch. Carries the 1-based index of the edit that failed so a
 * caller can say which one without parsing the message.
 */
export class BodyPatchError extends Error {
  constructor(
    message: string,
    readonly editIndex: number,
  ) {
    super(message);
    this.name = 'BodyPatchError';
  }
}

/** Every non-overlapping offset at which `needle` occurs. */
function occurrences(haystack: string, needle: string): number[] {
  const found: number[] = [];
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return found;
    found.push(at);
    from = at + needle.length;
  }
}

/** 1-based line containing `offset`. */
function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === '\n') line++;
  }
  return line;
}

function countLines(text: string): number {
  return text === '' ? 0 : text.split('\n').length;
}

function preview(text: string): string {
  return text.length > FIND_PREVIEW_CHARS
    ? text.slice(0, FIND_PREVIEW_CHARS)
    : text;
}

/**
 * Whitespace-insensitive copy, for the near-miss hint only — never for
 * matching. Per-line so the line count survives, which is what makes an
 * offset in the normalised copy map back to a real line number.
 */
function normalizeWhitespace(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n');
}

/**
 * The most likely reason a `find` misses: a body a human edited in the browser
 * came back through BlockNote's markdown serialiser with its spacing reflowed.
 * Worth twenty lines to turn "not found" into "not found, look at line 48".
 */
function whitespaceHint(haystack: string, needle: string): string {
  const matches = occurrences(
    normalizeWhitespace(haystack),
    normalizeWhitespace(needle),
  );
  if (matches.length !== 1) return '';
  const line = lineAt(normalizeWhitespace(haystack), matches[0]);
  return `\nA passage at line ${line} differs from your \`find\` only in whitespace — copy that line as it is stored.`;
}

/** The final text around an edit, gutter-numbered, marked on the changed line. */
function excerpt(text: string, line: number): string {
  const lines = text.split('\n');
  const first = Math.max(1, line - CONTEXT_LINES);
  const last = Math.min(lines.length, line + CONTEXT_LINES);
  const width = String(last).length;
  const out: string[] = [];
  for (let n = first; n <= last; n++) {
    const marker = n === line ? '>' : ' ';
    out.push(`${marker} ${String(n).padStart(width)} | ${lines[n - 1]}`);
  }
  return out.join('\n');
}

/**
 * Apply `edits` to `original`, in order, each against the result of the last.
 *
 * Sequential rather than all-against-the-original for three reasons: it is how
 * every edit tool a model has seen behaves, so the intuition transfers; it
 * makes the uniqueness check stricter, because an edit that accidentally
 * creates a second copy of a later edit's `find` is caught instead of silently
 * patching the wrong one; and applying everything to the original would need a
 * rule for overlapping edits whose only safe answer is to reject them anyway.
 *
 * All-or-nothing, structurally: the result is built in a local and returned
 * only once every edit has landed, so there is no half-patched body to write.
 *
 * @throws {BodyPatchError} on the first edit that does not match exactly once.
 */
export function applyBodyEdits(
  original: string,
  edits: BodyEdit[],
): BodyPatchResult {
  if (!Array.isArray(edits) || edits.length === 0) {
    throw new BodyPatchError(
      'patch_task_body needs at least one edit. Each edit is {"find": "<exact text from the current body>", "replace": "<what it becomes>"}.',
      0,
    );
  }
  if (edits.length > MAX_EDITS) {
    throw new BodyPatchError(
      `patch_task_body accepts at most ${MAX_EDITS} edits in one call; ${edits.length} were given. Split the change into smaller, separately-verifiable calls.`,
      0,
    );
  }

  const total = edits.length;
  let text = original;
  // Offsets are kept in the coordinates of the text as it stands, and shifted
  // as later edits move them, so every line number reported at the end refers
  // to the same document the caller can go and read.
  const landed: { at: number; edit: BodyEdit; index: number }[] = [];

  for (let i = 0; i < total; i++) {
    const edit = edits[i];
    const index = i + 1;
    const where = `Edit ${index} of ${total}`;

    if (typeof edit?.find !== 'string' || typeof edit?.replace !== 'string') {
      throw new BodyPatchError(
        `${where}: both \`find\` and \`replace\` must be strings. Nothing was written.`,
        index,
      );
    }
    if (edit.find === '') {
      throw new BodyPatchError(
        `${where}: \`find\` is empty. An empty find matches everywhere, so it is refused. To add text, anchor on the line it should follow: put that line in \`find\`, and in \`replace\` repeat that line plus the new text. Nothing was written.`,
        index,
      );
    }
    if (edit.find === edit.replace) {
      throw new BodyPatchError(
        `${where} is a no-op: \`find\` and \`replace\` are identical. Nothing was written.`,
        index,
      );
    }

    const at = occurrences(text, edit.find);

    if (at.length === 0) {
      throw new BodyPatchError(
        `${where}: the \`find\` text was not found. It must match the stored markdown exactly — every space, list marker, blank line and line break. Nothing was written; the field is unchanged.\n` +
          `Looked for (first ${FIND_PREVIEW_CHARS} chars): ${JSON.stringify(preview(edit.find))}` +
          whitespaceHint(text, edit.find) +
          `\nRe-read the current body with get_task and copy the passage verbatim from the response. Do not retype it, and do not reuse text from earlier in this session.`,
        index,
      );
    }
    if (at.length > 1) {
      const lines = at.map((offset) => lineAt(text, offset));
      const shown = lines.slice(0, MAX_REPORTED_MATCHES).join(', ');
      const more =
        lines.length > MAX_REPORTED_MATCHES
          ? `, and ${lines.length - MAX_REPORTED_MATCHES} more`
          : '';
      throw new BodyPatchError(
        `${where}: the \`find\` text appears ${at.length} times (lines ${shown}${more}), so which one to change is ambiguous. Nothing was written; the field is unchanged.\n` +
          `Looked for (first ${FIND_PREVIEW_CHARS} chars): ${JSON.stringify(preview(edit.find))}\n` +
          `Extend \`find\` with the lines around it — the heading above it, or the line after it — until it appears exactly once, then send the call again.`,
        index,
      );
    }

    const offset = at[0];
    const delta = edit.replace.length - edit.find.length;
    text =
      text.slice(0, offset) +
      edit.replace +
      text.slice(offset + edit.find.length);
    for (const prior of landed) {
      if (prior.at > offset) prior.at += delta;
    }
    landed.push({ at: offset, edit, index });
  }

  if (text.trim() === '') {
    throw new BodyPatchError(
      'This patch would leave the field empty. Nothing was written. If clearing it is really intended, use update_task.',
      total,
    );
  }

  return {
    text,
    edits: landed.map(({ at, edit, index }) => {
      const line = lineAt(text, at);
      return {
        index,
        line,
        linesRemoved: countLines(edit.find),
        linesAdded: countLines(edit.replace),
        find: preview(edit.find),
        replace: preview(edit.replace),
        truncated:
          edit.find.length > FIND_PREVIEW_CHARS ||
          edit.replace.length > FIND_PREVIEW_CHARS,
        // Read from the final text, so a region a later edit changed again
        // shows its latest state. Best effort, and the honest answer to
        // "what does the field say now?".
        context: excerpt(text, line),
      };
    }),
    before: { lines: countLines(original), chars: original.length },
    after: { lines: countLines(text), chars: text.length },
  };
}
