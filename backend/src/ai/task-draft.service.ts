import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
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
  type OpenQuestion,
} from './tools/task-draft.tool';
import { syncWorkspaceToDefault } from './workspace-git';
import { GitService } from '../git/git.service';
import { KanbanService, type TaskView } from '../kanban/kanban.service';
import { BoardWorkspaceResolver } from '../projects/board-workspace-resolver';
import {
  formatBoardReposForPrompt,
  type BoardWorkspace,
} from '../common/board-workspace';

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
 * several minutes.
 *
 * The last few of these turns are not research: the engine takes the read
 * tools away and leaves only `submit_task_draft`, so the run ends in a filed
 * ticket rather than in an exhausted budget.
 */
const MAX_RESEARCH_TURNS = 24;

/**
 * Mirrors `FINAL_TURN_ATTEMPTS` in the engine — how many of the turns above
 * are reserved for filing. Only used to tell the model where the line is, so
 * a drift here costs an inaccurate sentence in the prompt, nothing more.
 */
const FINAL_TURN_ATTEMPTS = 3;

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
  /**
   * Raised as comment threads on the card once it exists, not written into any
   * of the bodies above. The caller creates the task, then posts these.
   */
  openQuestions: OpenQuestion[];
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
  '',
  'No ## Open Questions, ## Technical Notes, ## Acceptance Criteria or',
  '## Attachments section at the end. Questions go in `openQuestions`, the',
  'first two are their own fields, and uploaded files are added for you.',
  '',
  '=== openQuestions — what is still undecided ===',
  'Each one is posted to the card as its own discussion thread, so people can',
  'argue them separately and settle them one at a time. Keep them separable:',
  'one decision per entry, and write the question so a stakeholder could answer',
  'it without reading code.',
  '',
  'For each, say what it `blocks` — the part of the ticket that hangs on the',
  'answer — and give a `recommendation`: what you would do by default, and why.',
  '',
  'Only genuine ambiguity qualifies. Not questions the codebase already answers,',
  'and not technical design decisions, which belong to the planning stage. Send',
  'an empty list when nothing material is undecided; padding this out with',
  'questions nobody needs to answer is worse than sending none.',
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
  'EVERY PATH RELATIVE TO THE WORKSPACE ROOT. The workspace holds one folder',
  'per repository (listed in the prompt), so a path starts with that folder:',
  '`api/src/kanban/kanban.service.ts`, never an absolute path and never a home',
  'directory. Your tools will hand you absolute paths; strip the prefix before',
  'writing them down. The same goes for localhost dev URLs and any personal',
  'directory name.',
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
  'still write one, and raise the suggested breakdown as an open question',
  'rather than quietly widening it.',
  '',
  'MARKDOWN. All three fields are parsed into a BlockNote rich-text editor:',
  'headings, emphasis, fenced code blocks with a language tag, bullet and',
  'numbered lists, "- [ ] " checklists, tables, blockquotes and dividers, with',
  'a blank line between blocks. Raw HTML is flattened to plain text.',
  '',
  `BUDGET. Your research is capped at ${MAX_RESEARCH_TURNS - FINAL_TURN_ATTEMPTS} rounds of tool calls, after`,
  'which the research tools are taken away and filing the ticket is the only',
  'move you have left. So pace yourself: go broad early, and stop reading once',
  'you can write accurate requirements. A good spec filed beats a perfect one',
  'that never lands — anything you could not confirm belongs in `openQuestions`',
  'or in the technical notes, not in one more search.',
  '',
  'FINISHING: when the research is done, call `submit_task_draft`. That call is',
  'the answer — do not write the ticket out as text instead. Fill in every',
  'field: a call missing the description or the acceptance criteria is rejected',
  'and nothing is saved, and you must then call it again with the whole ticket.',
  'Once a call comes back accepted, stop.',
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
    private readonly kanban: KanbanService,
    private readonly boardWorkspaces: BoardWorkspaceResolver,
  ) {}

  /**
   * Files the card now and writes it afterwards.
   *
   * The research run takes minutes, and holding a modal open for it meant
   * either watching a spinner or losing the work by navigating away. Filing
   * first makes the card the thing you wait on rather than the dialog: it is
   * on the board, it can be dragged, and the board says the agent is still
   * writing it.
   *
   * Returns as soon as the card exists. The run is deliberately not awaited —
   * see `runDraft` for what happens to it.
   */
  async createAndDraft(
    projectId: string,
    boardId: string,
    columnId: string,
    brief: string,
    attachments: DraftAttachment[],
    userId: string,
  ): Promise<TaskView> {
    // Validated before the card is filed: a brief over the limit should be a
    // message in the dialog the person is still looking at, not a card that
    // appears on the board and immediately fails.
    const note = this.assertDraftable(brief, attachments);

    // The access check comes first, so a non-member learns nothing about the
    // board from the workspace check below.
    await this.kanban.getBoardSummary(projectId, boardId, userId);

    // A board with nothing cloned has nothing to research, and a spec written
    // without the code is what this feature exists not to produce. 400 before
    // any card is filed; the dialog offers "create the task as is" instead.
    await this.boardWorkspaces.requireClonedWorkspace(projectId, boardId);

    const task = await this.kanban.createDraftingTask(
      projectId,
      boardId,
      columnId,
      // The note's first line, which is what "create as is" would have used.
      // Only ever seen if the run fails — until then the board shows the run.
      note.split('\n')[0].trim().slice(0, MAX_TITLE_CHARS) || 'Untitled',
      userId,
    );

    void this.runDraft(projectId, boardId, task.id, note, attachments);
    return task;
  }

  /**
   * The background half of `createAndDraft`.
   *
   * Nothing awaits this, so nothing can be thrown out of it — every ending has
   * to be written onto the card, because the card is the only place anyone is
   * still looking. A process that dies mid-run leaves the mark behind, which
   * `KanbanService.onModuleInit` clears on the way back up.
   */
  private async runDraft(
    projectId: string,
    boardId: string,
    taskId: string,
    brief: string,
    attachments: DraftAttachment[],
  ): Promise<void> {
    try {
      // Read again rather than reused from the request: a re-clone started in
      // between would have wiped the folders it described.
      const workspace = await this.boardWorkspaces.requireClonedWorkspace(
        projectId,
        boardId,
      );
      const draft = await this.draft(workspace, brief, attachments);
      await this.kanban.applyDraft(boardId, taskId, draft);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'The draft run did not finish';
      this.logger.error(`Draft run failed for task ${taskId}: ${message}`);
      try {
        await this.kanban.failDraft(boardId, taskId, message);
      } catch (markErr) {
        // The card is left marked `drafting` and will be cleared at the next
        // boot. Worth a line in the log, but there is nowhere else to go.
        this.logger.error(
          `Could not mark task ${taskId} as a failed draft: ${
            markErr instanceof Error ? markErr.message : String(markErr)
          }`,
        );
      }
    }
  }

  /** The note and attachment limits. Returns the trimmed note. */
  private assertDraftable(
    brief: string,
    attachments: DraftAttachment[],
  ): string {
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
    return note;
  }

  /** Writes the draft against a board workspace with at least one clone. */
  private async draft(
    workspace: BoardWorkspace,
    brief: string,
    attachments: DraftAttachment[] = [],
  ): Promise<TaskDraft> {
    const note = this.assertDraftable(brief, attachments);

    const project = await this.projectRepo.findOne({
      where: { id: workspace.projectId },
    });

    const parsed = await this.ask(
      workspace,
      this.buildPrompt(
        note,
        project?.name ?? 'this project',
        workspace,
        attachments,
      ),
    );

    return {
      title: parsed.title.slice(0, MAX_TITLE_CHARS),
      description: this.appendAttachments(
        parsed.description.slice(0, MAX_DESCRIPTION_CHARS),
        attachments,
      ),
      technicalNotes: parsed.technicalNotes.slice(0, MAX_TECHNICAL_NOTES_CHARS),
      acceptanceCriteria: parsed.acceptanceCriteria,
      openQuestions: parsed.openQuestions,
    };
  }

  private buildPrompt(
    note: string,
    projectName: string,
    workspace: BoardWorkspace,
    attachments: DraftAttachment[],
  ): string {
    const parts: string[] = [
      `Project: ${projectName}`,
      `Board: ${workspace.boardName}`,
      '\n## Repositories in this workspace\n' +
        'The workspace root holds one folder per repository. Every path you' +
        ' read or write down is relative to the workspace root and starts' +
        ' with one of these folders.\n\n' +
        formatBoardReposForPrompt(workspace.repos),
    ];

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

  private async ask(
    workspace: BoardWorkspace,
    prompt: string,
  ): Promise<CapturedDraft> {
    const apiKey =
      this.configService.get<string>('ANTHROPIC_API_KEY', '') ||
      this.configService.get<string>('DEEPSEEK_API_KEY', '');

    // The spec has to describe the code as it stands on the mainline. These
    // clones are shared and read-only, so whatever is in the tree is a
    // leftover — a branch checked out for an older question, a half-applied
    // change — and a ticket written against that is a ticket about a state
    // nobody else can see. Each cloned repository folder is synced on its
    // own; the board root is not a repository and is never touched. Never
    // throws; a repo that will not sync is read as it last stood and said so
    // in the log.
    const synced = await syncWorkspaceToDefault(
      workspace.root,
      (origin) => this.gitService.authenticatedUrlForRemote(origin),
      workspace.clonedRepos.map((repo) => repo.folder!),
    );
    const stale = synced.filter((repo) => !repo.upToDate);
    if (stale.length > 0) {
      this.logger.warn(
        `Drafting against stale checkouts: ${stale
          .map((repo) => `${repo.repo} (${repo.error ?? 'unknown'})`)
          .join('; ')}`,
      );
    }

    const { tool: submitTool, captured } = createTaskDraftCapture();

    // Read-only, matching the comment AI: drafting inspects the project, it
    // does not change it. `web_fetch` is here so a note that quotes a link —
    // an error page, a doc, a vendor changelog — can be followed.
    const readTools = [
      readFileTool,
      readFilesTool,
      listDirectoryTool,
      searchCodeTool,
      listImportsTool,
      webFetchTool,
    ];

    const engine = new AnthropicEngine({
      apiKey,
      baseUrl: this.configService.get<string>('ANTHROPIC_BASE_URL'),
      model: this.configService.get<string>('AI_MODEL', 'deepseek-v4-pro'),
      tools: [...readTools, submitTool],
      workspaceRoot: workspace.root,
      projectId: workspace.projectId,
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
        // Not salvaged. This path is already reading a reply that should have
        // been a tool call, and a mangled question raised as its own thread on
        // the card is worse than no question at all.
        openQuestions: [],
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
