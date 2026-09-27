import type { AITool } from './tool.interface';

export interface OpenQuestion {
  /** The question itself, as a single sentence. */
  question: string;
  /** What stays undecided until it is answered. */
  blocks: string;
  /** What to do if nobody has a better idea. */
  recommendation: string;
}

export interface CapturedDraft {
  title: string;
  description: string;
  technicalNotes: string;
  acceptanceCriteria: string;
  /** Each becomes its own comment thread on the card, not a description section. */
  openQuestions: OpenQuestion[];
}

/** How many questions one ticket may raise before they stop being read. */
const MAX_OPEN_QUESTIONS = 8;

/**
 * Open questions are the one optional field, so they are read leniently: a
 * malformed entry is dropped rather than failing a draft that is otherwise
 * complete. A question with no text is not a question.
 */
function readOpenQuestions(raw: unknown): OpenQuestion[] {
  if (!Array.isArray(raw)) return [];

  const questions: OpenQuestion[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const read = (key: string): string =>
      typeof record[key] === 'string' ? record[key].trim() : '';

    const question = read('question');
    if (!question) continue;

    questions.push({
      question,
      blocks: read('blocks'),
      recommendation: read('recommendation'),
    });
    if (questions.length === MAX_OPEN_QUESTIONS) break;
  }
  return questions;
}

/**
 * The draft comes back as a tool call rather than as text the service parses.
 *
 * Asking for bare JSON in the reply is the obvious alternative and it is not
 * reliable here: a model mid-way through tool calls will happily answer the
 * next turn with more tool calls, or wrap the object in prose, and every one
 * of those is a lost run. A tool call has a schema the API itself enforces.
 */
export function createTaskDraftCapture(): {
  tool: AITool;
  captured: () => CapturedDraft | null;
} {
  let draft: CapturedDraft | null = null;

  const tool: AITool = {
    name: 'submit_task_draft',
    description: [
      'Submit the finished task. Call this exactly once, when you have',
      'everything you need — it is how you deliver the answer, not a step',
      'along the way. After it returns you are done; make no further calls.',
    ].join('\n'),
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description:
            'One line, under 120 characters, imperative and specific.',
        },
        description: {
          type: 'string',
          description:
            'The stakeholder-facing requirements, in GitHub-Flavored Markdown: ## Overview, ## The Goal, ## User Stories and ## Requirements. No code, no identifiers, no file paths, no framework words. No Open Questions, technical notes, acceptance criteria or attachments section — each of those lives elsewhere.',
        },
        technicalNotes: {
          type: 'string',
          description:
            'What the research found, for the developer who builds this: where it lands, what already exists, constraints and gotchas. Every path relative to the project root. No build order, schema or API design. Empty string only if the research genuinely turned up nothing.',
        },
        acceptanceCriteria: {
          type: 'string',
          description:
            'A "- [ ] " checklist of observable outcomes, one per line. Empty string if the note is too vague to support any.',
        },
        openQuestions: {
          type: 'array',
          description:
            'Only things genuinely undecided, where the answer would change what gets built. Each becomes its own discussion thread on the card, so keep them separable — one decision per entry. Omit or send an empty list when nothing is undecided; questions the research already answered, and technical design choices, do not belong here.',
          items: {
            type: 'object',
            properties: {
              question: {
                type: 'string',
                description:
                  'The question as one sentence, answerable by a stakeholder without reading code.',
              },
              blocks: {
                type: 'string',
                description:
                  'What cannot be settled until this is answered — the part of the ticket that hangs on it.',
              },
              recommendation: {
                type: 'string',
                description:
                  'What you would do by default, and why. One or two sentences.',
              },
            },
            required: ['question', 'blocks', 'recommendation'],
          },
        },
      },
      required: ['title', 'description', 'acceptanceCriteria'],
    },
    execute(input: Record<string, unknown>): Promise<string> {
      const field = (key: string): string =>
        typeof input[key] === 'string' ? input[key].trim() : '';

      const title = field('title');
      const description = field('description');
      const technicalNotes = field('technicalNotes');
      const acceptanceCriteria = field('acceptanceCriteria');

      // A half-filled call is rejected rather than banked. It arrives when the
      // model runs out of output tokens part-way through writing the three
      // bodies, and the fields that did not make it come back as absent rather
      // than as an error — so accepting the first call regardless is how a
      // ticket ends up with nothing but a title on it.
      const missing = [
        !title && 'title',
        !description && 'description',
        !acceptanceCriteria && 'acceptanceCriteria',
      ].filter(Boolean);

      if (missing.length > 0) {
        return Promise.resolve(
          `Rejected: ${missing.join(', ')} ${
            missing.length === 1 ? 'is' : 'are'
          } empty. Nothing was saved. Call submit_task_draft again with every ` +
            'field filled in. If you ran out of room, write each body tighter ' +
            'rather than leaving one out.',
        );
      }

      // First complete call wins. A second one is the model second-guessing
      // itself without having been told the first was taken.
      if (!draft) {
        draft = {
          title,
          description,
          technicalNotes,
          acceptanceCriteria,
          openQuestions: readOpenQuestions(input.openQuestions),
        };
      }

      return Promise.resolve(
        'Draft accepted. You are finished — reply with "Done." and make no further tool calls.',
      );
    },
  };

  return { tool, captured: () => draft };
}
