import type { AITool } from './tool.interface';
import type { BodyEdit } from '../../kanban/body-patch';

export interface CapturedResolution {
  /** False when the thread never actually settled on anything. */
  agreed: boolean;
  /**
   * What was decided, in one short paragraph — or, when `agreed` is false, what
   * is still missing before it can be.
   */
  resolution: string;
  descriptionEdits: BodyEdit[];
  acceptanceCriteriaEdits: BodyEdit[];
}

/** A resolution rewriting more than this is rewriting the card, not patching it. */
const MAX_EDITS_PER_FIELD = 12;

function readEdits(raw: unknown): BodyEdit[] {
  if (!Array.isArray(raw)) return [];

  const edits: BodyEdit[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const find = typeof record.find === 'string' ? record.find : '';
    // An empty `replace` is a deletion and is allowed; an empty `find` is not
    // an edit at all, since there is nothing for it to land on.
    if (!find) continue;
    edits.push({
      find,
      replace: typeof record.replace === 'string' ? record.replace : '',
    });
    if (edits.length === MAX_EDITS_PER_FIELD) break;
  }
  return edits;
}

const EDIT_LIST_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      find: {
        type: 'string',
        description:
          'Exact text to replace, copied verbatim from the field as it was shown to you. Must appear exactly once.',
      },
      replace: {
        type: 'string',
        description: 'What it becomes. An empty string deletes it.',
      },
    },
    required: ['find', 'replace'],
  },
} as const;

/**
 * Captures the outcome of a settled open question: what was agreed, and the
 * edits that fold it into the card.
 *
 * The same tool-call-not-JSON reasoning as the draft capture, plus one of its
 * own — the edits have to survive verbatim. A `find` that comes back through
 * prose has had its whitespace and escaping reflowed and will no longer match
 * the stored markdown.
 */
export function createResolutionCapture(): {
  tool: AITool;
  captured: () => CapturedResolution | null;
} {
  let resolution: CapturedResolution | null = null;

  const tool: AITool = {
    name: 'submit_resolution',
    description: [
      'Record what the thread decided and fold it into the card. Call this',
      'once, when you have read the whole discussion — it is how you deliver',
      'the answer, not a step along the way.',
      '',
      'If the thread did not actually settle the question, call it with',
      'agreed=false and no edits. Saying so is a valid outcome; inventing a',
      'decision nobody made is not.',
    ].join('\n'),
    inputSchema: {
      type: 'object',
      properties: {
        agreed: {
          type: 'boolean',
          description:
            'True only if the discussion reached a decision you could state without guessing. An unanswered question, a thread that trailed off, or people still disagreeing is false.',
        },
        resolution: {
          type: 'string',
          description:
            'What was decided and who decided it, in one short paragraph a stakeholder could read. When agreed=false, say instead what is still missing before this can be settled.',
        },
        descriptionEdits: {
          ...EDIT_LIST_SCHEMA,
          description:
            'Edits folding the decision into the description. Keep them minimal and surgical: change the requirement the decision touches, and leave every other sentence alone. Stakeholder language only — no code, identifiers, paths or framework words. Empty when the decision changes nothing there.',
        },
        acceptanceCriteriaEdits: {
          ...EDIT_LIST_SCHEMA,
          description:
            'Edits to the "- [ ] " checklist, in the same style. Usually adding or rewording a criterion the decision now makes checkable. Empty when nothing there changes.',
        },
      },
      required: ['agreed', 'resolution'],
    },
    execute(input: Record<string, unknown>): Promise<string> {
      const agreed = input.agreed === true;
      const text =
        typeof input.resolution === 'string' ? input.resolution.trim() : '';

      if (!text) {
        return Promise.resolve(
          'Rejected: resolution is empty. Nothing was saved. Call submit_resolution again, saying either what was decided or what is still missing.',
        );
      }

      const descriptionEdits = readEdits(input.descriptionEdits);
      const acceptanceCriteriaEdits = readEdits(input.acceptanceCriteriaEdits);

      // A thread that settled nothing has nothing to write into the card. Edits
      // alongside agreed=false mean the model contradicted itself, and the safe
      // reading is the one that changes no text.
      if (
        !agreed &&
        (descriptionEdits.length || acceptanceCriteriaEdits.length)
      ) {
        return Promise.resolve(
          'Rejected: agreed is false but you sent edits. Nothing was saved. Either the thread settled the question — call again with agreed=true — or it did not, in which case send no edits.',
        );
      }

      if (!resolution) {
        resolution = {
          agreed,
          resolution: text,
          descriptionEdits,
          acceptanceCriteriaEdits,
        };
      }

      return Promise.resolve(
        'Resolution accepted. You are finished — reply with "Done." and make no further tool calls.',
      );
    },
  };

  return { tool, captured: () => resolution };
}
