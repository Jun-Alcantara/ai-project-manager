import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as fs from 'fs';
import { Project } from '../entities/project.entity';
import { AnthropicEngine } from './engine/anthropic.engine';
import {
  listDirectoryTool,
  readFileTool,
  readFilesTool,
  searchCodeTool,
} from './tools/file-tools';
import { listImportsTool } from './tools/list-imports.tool';
import { webFetchTool } from './tools/web-fetch.tool';
import {
  createTaskDraftCapture,
  type CapturedDraft,
} from './tools/task-draft.tool';
import { resolveWorkspaceRoot } from '../common/workspace-path';
import { syncWorkspaceToDefault } from './workspace-git';
import { GitService } from '../git/git.service';

/** A card is read in a modal. Past this it stops being a brief. */
const MAX_DESCRIPTION_CHARS = 8000;

/** The research field carries more than the summary does, so it gets more. */
const MAX_TECHNICAL_NOTES_CHARS = 12_000;

/** Matches the column's own cap in CreateTaskDto. */
const MAX_TITLE_CHARS = 200;

/** A rough note, not an essay — the AI is here to expand it, not digest it. */
const MAX_BRIEF_CHARS = 10_000;

const MAX_ATTACHMENTS = 20;

/**
 * Someone is watching a spinner in a modal while this runs, so the research
 * has to be bounded. Left unbounded the model will happily read a polyrepo for
 * several minutes; the prompt tells it the same number so it can pace itself
 * rather than be cut off mid-thought.
 */
const MAX_RESEARCH_TURNS = 24;

/**
 * Three bodies in one tool call is a lot of output, and the default 4096 is
 * enough to truncate the last of them mid-sentence.
 */
const DRAFT_MAX_TOKENS = 16_000;

export interface DraftAttachment {
  /** An `/api/uploads/...` url, already stored by the uploads endpoint. */
  url: string;
  name: string;
}

export interface TaskDraft {
  title: string;
  description: string;
  technicalNotes: string;
  acceptanceCriteria: string;
}

const SYSTEM_PROMPT = [
  'You turn a rough note — a bug report, a complaint, a half-formed idea —',
  'into one spec ticket on a kanban board, grounded in this codebase rather',
  'than in generic advice.',
  '',
  'RESEARCH FIRST. Read the repository before you write anything. A spec that',
  'could have been written without opening the repo is a failed spec. Search',
  "and read; don't skim filenames. Find the real roles, the real surfaces, the",
  'half-built pieces, the feature to imitate, the constraints. Be economical —',
  'targeted searches and reads, not an audit — but do not skip it.',
  '',
  'You are READ-ONLY and this is the SPECIFY stage only. Do not design the',
  'solution, write a build order, or propose a schema or an API. What and why,',
  'not how. Never write as though you have changed anything.',
  '',
  'THREE SEPARATE DOCUMENTS. The card shows them as three tabs, and they must',
  'stay apart. Nothing technical leaks up into the description; nothing',
  'requirement-shaped gets restated down in the notes; the criteria are not',
  'repeated as a heading in either.',
  '',
  '=== description — for whoever decides WHETHER this gets built ===',
  'A founder, a client, a product owner. Assume they have never opened the',
  'codebase and do not read code. If a sentence would make them stop and ask',
  '"what does that mean?", it has failed.',
  '',
  'NEVER in the description: code of any kind; class, method or constant',
  'names; table or column names; query or ORM fragments; framework vocabulary',
  '(controller, middleware, migration, endpoint, route, model, index, foreign',
  'key, nullable); file paths of any kind.',
  '',
  'Translate instead. "Only a Super Admin can change this", not',
  '"`Role::SUPER_ADMIN` can edit it". A bug you found is worth raising — give',
  'its consequence, not its mechanism. The mechanism goes in the notes.',
  '',
  'Use these ## sections, in this order:',
  '- ## Overview — one short paragraph: what this is and why it exists.',
  "- ## The Goal — the outcome from the user's point of view, one or two",
  '  sentences. Not a task list.',
  '- ## User Stories — one bullet each, in the form: As a **<role>**, I want',
  '  **<capability>**, so that **<benefit>**. Use the roles this system',
  '  actually has, the ones you found in the repo — not invented personas.',
  '  Cover the admin or operator side when there is one. A "so that" that just',
  '  restates the capability is not earning its place.',
  '- ## Requirements — what must be true when this is done. Bullets, each',
  '  concrete and testable, each stated as observable behaviour rather than as',
  '  a change to the code. Group under ### subsections named for a part of the',
  '  product a stakeholder would recognise, never for a layer of the stack.',
  '- ## Open Questions — ONLY if something material is genuinely undecided and',
  '  the answer would change what gets built. Number them; for each say what it',
  '  blocks and give a recommended default. Leave the section out entirely if',
  '  there are none.',
  '',
  'No ## Technical Notes, ## Acceptance Criteria or ## Attachments section at',
  'the end — the first two are their own fields, and uploaded files are added',
  'for you.',
  '',
  '=== technicalNotes — for whoever BUILDS it ===',
  'Everything the description is forbidden to say, said once, properly. This is',
  'what stops the research being thrown away. Write it for a developer who',
  'knows the language but has never seen this repo:',
  '- Where it lands — the modules, files and entities the change touches.',
  '- What already exists — half-built pieces, the feature to imitate, the',
  '  utility to reuse, the pattern this codebase follows for this kind of work.',
  '- Constraints and gotchas — auth boundaries, third-party services in play,',
  '  data that must not move, the latent bug you found and how it works.',
  '',
  'Notes say "here is what is there". A plan says "here is what to do about',
  'it" — that is the next stage, not yours. No build order, no schema, no API',
  'design, no file-by-file task list.',
  '',
  'EVERY PATH RELATIVE TO THE PROJECT ROOT. `src/kanban/kanban.service.ts`,',
  'never an absolute path and never a home directory. Your tools will hand you',
  'absolute paths; strip the prefix before writing them down. The same goes for',
  'localhost dev URLs and any personal directory name.',
  '',
  '=== acceptanceCriteria — what the work is signed off against ===',
  'A "- [ ] " checklist, one list, no ## headings. Each item is something the',
  'stakeholder could confirm themselves by using the product: a thing they do,',
  'and what they should see. Not something only a developer could check by',
  'reading a database row. Every user story must be covered by at least one',
  'criterion. Include the failure and edge cases, not only the happy path. No',
  'sequencing, no file-by-file steps, no technical design.',
  '',
  '=== title ===',
  'Reads like a ticket: short, imperative, specific. "Add forgot-password flow',
  'with emailed reset tokens", not "Password stuff".',
  '',
  'SCOPE. Spec what was asked. If the note is big enough to be several tickets,',
  'still write one, and note the suggested breakdown under Open Questions',
  'rather than quietly widening it.',
  '',
  'MARKDOWN. All three fields are parsed into a BlockNote rich-text editor:',
  'headings, emphasis, fenced code blocks with a language tag, bullet and',
  'numbered lists, "- [ ] " checklists, tables, blockquotes and dividers, with',
  'a blank line between blocks. Raw HTML is flattened to plain text.',
  '',
  'BUDGET. Your research is capped at roughly 20 rounds of tool calls, and on',
  'the last one you will be made to file the ticket whether you feel ready or',
  'not. So pace yourself: go broad early, and stop reading once you can write',
  'accurate requirements. A good spec filed beats a perfect one that never',
  'lands — anything you could not confirm belongs under Open Questions, not in',
  'one more search.',
  '',
  'FINISHING: when the research is done, call `submit_task_draft` exactly once.',
  'That call is the answer — do not write the ticket out as text instead, and',
  'do not call it more than once. After it returns, stop.',
].join('\n');

/**
 * Drafts a kanban task from a free-text note.
 *
 * Deliberately its own engine rather than a chat session: this is one
 * request/response with a fixed output shape, and the board never sees the
 * turns it took to get there.
 */
@Injectable()
export class TaskDraftService {
  private readonly logger = new Logger(TaskDraftService.name);

  constructor(
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    private readonly configService: ConfigService,
    private readonly gitService: GitService,
  ) {}

  async draft(
    projectId: string,
    brief: string,
    attachments: DraftAttachment[] = [],
  ): Promise<TaskDraft> {
    const note = brief.trim();
    if (!note) {
      throw new BadRequestException('Describe the issue or idea first.');
    }
    if (note.length > MAX_BRIEF_CHARS) {
      throw new BadRequestException(
        `That note is ${note.length} characters, over the ${MAX_BRIEF_CHARS} limit. Trim it or create the task by hand.`,
      );
    }
    if (attachments.length > MAX_ATTACHMENTS) {
      throw new BadRequestException(
        `Up to ${MAX_ATTACHMENTS} attachments per task.`,
      );
    }

    const project = await this.projectRepo.findOne({
      where: { id: projectId },
    });

    const parsed = await this.ask(
      projectId,
      this.buildPrompt(note, project?.name ?? 'this project', attachments),
    );

    return {
      title: parsed.title.slice(0, MAX_TITLE_CHARS),
      description: this.appendAttachments(
        parsed.description.slice(0, MAX_DESCRIPTION_CHARS),
        attachments,
      ),
      technicalNotes: parsed.technicalNotes.slice(0, MAX_TECHNICAL_NOTES_CHARS),
      acceptanceCriteria: parsed.acceptanceCriteria,
    };
  }

  private buildPrompt(
    note: string,
    projectName: string,
    attachments: DraftAttachment[],
  ): string {
    const parts: string[] = [`Project: ${projectName}`];

    if (attachments.length > 0) {
      // Named, not linked: the model cannot see an image, and a url it was
      // handed is a url it may paste into the body. The real markdown is
      // appended after the fact.
      parts.push(
        '\n## Attached files\n' +
          attachments.map((a) => `- ${a.name}`).join('\n') +
          '\nThese are attached to the task already and will be shown at the' +
          ' bottom of the description. You cannot open them. Refer to them by' +
          ' name if it helps, and never write out their links yourself.',
      );
    }

    parts.push(`\n## The note\n\n${note}`);

    return parts.join('\n');
  }

  private async ask(projectId: string, prompt: string): Promise<CapturedDraft> {
    const apiKey =
      this.configService.get<string>('ANTHROPIC_API_KEY', '') ||
      this.configService.get<string>('DEEPSEEK_API_KEY', '');

    const workspaceRoot = resolveWorkspaceRoot(
      this.configService.get<string>('WORKSPACE_ROOT'),
      projectId,
    );

    // A project whose repositories have never been cloned still gets a draft —
    // just one written from the note alone. Handing the engine file tools
    // pointed at a directory that isn't there only buys failed tool calls.
    const hasWorkspace = fs.existsSync(workspaceRoot);
    if (!hasWorkspace) {
      this.logger.warn(
        `No workspace at ${workspaceRoot}; drafting from the note alone.`,
      );
    } else {
      // The spec has to describe the code as it stands on the mainline. These
      // clones are shared and read-only, so whatever is in the tree is a
      // leftover — a branch checked out for an older question, a half-applied
      // change — and a ticket written against that is a ticket about a state
      // nobody else can see. Never throws; a repo that will not sync is read
      // as it last stood and said so in the log.
      const synced = await syncWorkspaceToDefault(workspaceRoot, (origin) =>
        this.gitService.authenticatedUrlForRemote(origin),
      );
      const stale = synced.filter((repo) => !repo.upToDate);
      if (stale.length > 0) {
        this.logger.warn(
          `Drafting against stale checkouts: ${stale
            .map((repo) => `${repo.repo} (${repo.error ?? 'unknown'})`)
            .join('; ')}`,
        );
      }
    }

    const { tool: submitTool, captured } = createTaskDraftCapture();

    // Read-only, matching the comment AI: drafting inspects the project, it
    // does not change it. `web_fetch` is here so a note that quotes a link —
    // an error page, a doc, a vendor changelog — can be followed.
    const readTools = hasWorkspace
      ? [
          readFileTool,
          readFilesTool,
          listDirectoryTool,
          searchCodeTool,
          listImportsTool,
          webFetchTool,
        ]
      : [webFetchTool];

    const engine = new AnthropicEngine({
      apiKey,
      baseUrl: this.configService.get<string>('ANTHROPIC_BASE_URL'),
      model: this.configService.get<string>('AI_MODEL', 'deepseek-v4-pro'),
      tools: [...readTools, submitTool],
      workspaceRoot,
      projectId,
      maxTurns: MAX_RESEARCH_TURNS,
      finalTurnTool: submitTool.name,
    });

    // The text is drained and thrown away: the draft arrives through the
    // capture tool, and whatever the model says around the call is chatter.
    const text = (
      await engine.generate(SYSTEM_PROMPT, prompt, [], {
        maxTokens: DRAFT_MAX_TOKENS,
      })
    ).trim();

    const draft = captured();
    if (draft) return draft;

    // It talked instead of calling the tool. Rare, but the run is otherwise
    // paid for, so try to read a draft out of what it did say.
    const salvaged = this.parse(text);
    if (salvaged) return salvaged;

    this.logger.warn(
      `No submit_task_draft call and nothing parseable: ${text.slice(0, 500)}`,
    );
    throw new BadRequestException(
      'The AI did not return a usable draft. Try rewording the note, or create the task by hand.',
    );
  }

  /**
   * Salvage path only: reads a draft out of a reply that should have been a
   * `submit_task_draft` call. Returns null when there is nothing to read.
   */
  private parse(raw: string): CapturedDraft | null {
    const candidates = [raw];

    const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(raw);
    if (fenced?.[1]) candidates.push(fenced[1]);

    const firstBrace = raw.indexOf('{');
    const lastBrace = raw.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      candidates.push(raw.slice(firstBrace, lastBrace + 1));
    }

    for (const candidate of candidates) {
      let value: unknown;
      try {
        value = JSON.parse(candidate.trim());
      } catch {
        continue;
      }

      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;

      const obj = value as Record<string, unknown>;
      const title = typeof obj.title === 'string' ? obj.title.trim() : '';
      const description =
        typeof obj.description === 'string' ? obj.description.trim() : '';
      // Same bar as the capture tool: a title on its own is not a ticket, and
      // filing it as one is worse than saying the run failed.
      if (!title || !description) continue;

      return {
        title,
        description,
        technicalNotes:
          typeof obj.technicalNotes === 'string'
            ? obj.technicalNotes.trim()
            : '',
        acceptanceCriteria:
          typeof obj.acceptanceCriteria === 'string'
            ? obj.acceptanceCriteria.trim()
            : '',
      };
    }

    return null;
  }

  /**
   * Appended rather than left to the model: it never saw the files, so the
   * only trustworthy source for their links is the upload response.
   */
  private appendAttachments(
    description: string,
    attachments: DraftAttachment[],
  ): string {
    if (attachments.length === 0) return description;

    const lines = ['## Attachments', ''];
    for (const attachment of attachments) {
      lines.push(
        isImageName(attachment.name)
          ? `![${attachment.name}](${attachment.url})`
          : `- [${attachment.name}](${attachment.url})`,
      );
      lines.push('');
    }

    return `${description}\n\n${lines.join('\n')}`.trim();
  }
}

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

function isImageName(name: string): boolean {
  return IMAGE_EXTENSIONS.test(name);
}
