import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Project } from '../entities/project.entity';
import {
  KanbanService,
  type CommentWithUser,
  type TaskView,
} from '../kanban/kanban.service';
import { AnthropicEngine } from './engine/anthropic.engine';
import {
  listDirectoryTool,
  readFileTool,
  readFilesTool,
  searchCodeTool,
} from './tools/file-tools';
import { listImportsTool } from './tools/list-imports.tool';
import {
  createResolutionCapture,
  type CapturedResolution,
} from './tools/resolve-question.tool';
import { syncWorkspaceToDefault } from './workspace-git';
import { GitService } from '../git/git.service';
import { BoardWorkspaceResolver } from '../projects/board-workspace-resolver';
import {
  formatBoardReposForPrompt,
  type BoardWorkspace,
} from '../common/board-workspace';

/**
 * Far fewer turns than a draft gets. The card already carries the research;
 * this is a reading comprehension job on one thread, and the few tools it has
 * are for checking a claim someone made in the argument.
 */
const MAX_TURNS = 10;

/** Reserved for filing, matching the engine's own `FINAL_TURN_ATTEMPTS`. */
const FINAL_TURN_ATTEMPTS = 3;

/** Two bodies of edits in one call, so more room than the default 4096. */
const RESOLVE_MAX_TOKENS = 8000;

const SYSTEM_PROMPT = [
  'An open question was raised on a kanban ticket and argued out in its',
  'comment thread. Someone has now marked it resolved. Your job is to read the',
  'thread, work out what was actually decided, and fold that decision into the',
  'ticket.',
  '',
  'THE DECISION IS THEIRS, NOT YOURS. You are reporting what the people in the',
  'thread agreed. You are not casting a vote, breaking a tie, or improving on',
  'their answer. Where they chose something you would not have, write down what',
  'they chose.',
  '',
  'If the thread did not settle it — nobody answered, it trailed off, people',
  'are still disagreeing, or the replies are about something else — call',
  '`submit_resolution` with agreed=false and no edits, and say what is still',
  'missing. That is a correct outcome and a common one. Inventing a decision',
  'nobody made is the one thing you must not do. A single reply can settle a',
  'question, and silence cannot.',
  '',
  'WRITING IT IN. The decision changes the ticket, so the ticket has to stop',
  'saying whatever it said while the question was open.',
  '',
  '- `descriptionEdits` — find/replace pairs against the description. Copy each',
  '  `find` verbatim out of the text you were shown; it must appear exactly',
  '  once, so include the line above or below when a bare sentence would match',
  '  in more than one place. Change the requirement the decision touches and',
  '  nothing else: every sentence you do not quote comes through untouched, and',
  '  that is the point.',
  '- `acceptanceCriteriaEdits` — the same, against the "- [ ] " checklist.',
  '  Usually a criterion to add or reword, now that the decision makes an',
  '  outcome checkable that was not before.',
  '',
  'Send no edits for a field the decision does not change. Adding a line to say',
  'a question was settled is not an edit worth making — the thread already says',
  'that.',
  '',
  'THE DESCRIPTION IS FOR STAKEHOLDERS. Same rules it was written under: no',
  'code, no class or table names, no file paths, no framework vocabulary. Say',
  'what a person experiences. If the thread settled a technical point, write',
  'its consequence in plain words.',
  '',
  'To add a line, quote the line before it in `find` and repeat that line plus',
  'the new one in `replace`. There is no insert-at-a-point mode.',
  '',
  'TOOLS. You have read-only access to the repository, for checking a claim',
  'someone made in the argument. The research is already on the card — read it',
  'before you go looking. Most resolutions need no tools at all.',
  '',
  `BUDGET. ${MAX_TURNS - FINAL_TURN_ATTEMPTS} rounds of tool calls, after which filing is the only move you`,
  'have left.',
  '',
  'FINISHING: call `submit_resolution` once. A call with an empty resolution is',
  'rejected, as is one that sends edits alongside agreed=false. Once a call',
  'comes back accepted, stop.',
].join('\n');

/**
 * Settles an open question by reading its thread and writing the outcome into
 * the card.
 *
 * Synchronous, unlike the comment AI: the person pressed resolve and is
 * watching the thread for it to close, and a resolution that fails needs to
 * leave the question open rather than half-applied.
 */
@Injectable()
export class OpenQuestionService {
  private readonly logger = new Logger(OpenQuestionService.name);

  constructor(
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    private readonly configService: ConfigService,
    private readonly kanbanService: KanbanService,
    private readonly gitService: GitService,
    private readonly boardWorkspaces: BoardWorkspaceResolver,
  ) {}

  async resolve(
    projectId: string,
    boardId: string,
    taskId: string,
    commentId: string,
    userId: string,
  ): Promise<{ task: TaskView; comment: CommentWithUser }> {
    const { question, replies } = await this.kanbanService.loadQuestionThread(
      taskId,
      commentId,
    );

    if (question.resolvedAt) {
      throw new BadRequestException('That question is already resolved.');
    }
    if (replies.length === 0) {
      throw new BadRequestException(
        'Nothing has been said in this thread yet, so there is no agreement to record. Discuss it first, then resolve.',
      );
    }

    const detail = await this.kanbanService.getTask(
      projectId,
      boardId,
      taskId,
      userId,
    );

    // The board's own folder, never the project's. A board with nothing
    // cloned can still be resolved — reading the thread needs no code — the
    // run just gets no file tools and is told why.
    const workspace = await this.boardWorkspaces.resolveBoardWorkspace(
      projectId,
      boardId,
    );

    const outcome = await this.ask(
      workspace,
      this.buildPrompt(detail.task, question.content, replies, workspace),
    );

    if (!outcome.agreed) {
      throw new BadRequestException(
        `This thread has not settled the question yet, so nothing was changed.\n\n${outcome.resolution}`,
      );
    }

    return this.kanbanService.applyQuestionResolution(
      projectId,
      boardId,
      taskId,
      commentId,
      outcome,
      userId,
    );
  }

  private buildPrompt(
    task: TaskView,
    question: string,
    replies: CommentWithUser[],
    workspace: BoardWorkspace,
  ): string {
    const parts: string[] = [
      `Ticket ${task.reference ?? task.id}: ${task.title}`,
      '',
      '## Repositories you can read',
      '',
      workspace.clonedRepos.length > 0
        ? 'One folder per repository; paths are relative to the workspace root.\n\n' +
          formatBoardReposForPrompt(workspace.repos)
        : 'None — this board has no repository cloned yet, so you have no file' +
          ' tools. Work from the thread and the ticket alone.',
      '',
      '## The open question',
      '',
      question,
      '',
      '## The discussion, oldest first',
      '',
    ];

    for (const reply of replies) {
      // Who said it matters to the outcome — "the client said no" and "a
      // developer wondered aloud" settle a question very differently.
      const who = reply.user
        ? `${reply.user.firstName} ${reply.user.lastName}`.trim()
        : (reply.agentName ?? 'Someone');
      parts.push(`### ${who}`, '', reply.content, '');
    }

    parts.push(
      '## The description as it stands',
      '',
      task.description?.trim() || '(empty)',
      '',
      '## The acceptance criteria as they stand',
      '',
      task.acceptanceCriteria?.trim() || '(empty)',
    );

    if (task.technicalNotes?.trim()) {
      parts.push(
        '',
        '## The technical notes, for context only — you cannot edit these',
        '',
        task.technicalNotes.trim(),
      );
    }

    return parts.join('\n');
  }

  private async ask(
    workspace: BoardWorkspace,
    prompt: string,
  ): Promise<CapturedResolution> {
    const apiKey =
      this.configService.get<string>('ANTHROPIC_API_KEY', '') ||
      this.configService.get<string>('DEEPSEEK_API_KEY', '');

    const hasWorkspace = workspace.clonedRepos.length > 0;
    if (hasWorkspace) {
      // Per repository folder; the board root itself is not a repository.
      await syncWorkspaceToDefault(
        workspace.root,
        (origin) => this.gitService.authenticatedUrlForRemote(origin),
        workspace.clonedRepos.map((repo) => repo.folder!),
      );
    }

    const { tool: submitTool, captured } = createResolutionCapture();

    const engine = new AnthropicEngine({
      apiKey,
      baseUrl: this.configService.get<string>('ANTHROPIC_BASE_URL'),
      model: this.configService.get<string>('AI_MODEL', 'deepseek-v4-pro'),
      tools: hasWorkspace
        ? [
            readFileTool,
            readFilesTool,
            listDirectoryTool,
            searchCodeTool,
            listImportsTool,
            submitTool,
          ]
        : [submitTool],
      workspaceRoot: workspace.root,
      projectId: workspace.projectId,
      maxTurns: MAX_TURNS,
      finalTurnTool: submitTool.name,
    });

    await engine.generate(SYSTEM_PROMPT, prompt, [], {
      maxTokens: RESOLVE_MAX_TOKENS,
    });

    const outcome = captured();
    if (!outcome) {
      this.logger.warn('Resolution run produced no submit_resolution call');
      throw new BadRequestException(
        'The AI could not read a decision out of this thread. Try again, or say the decision plainly in a reply first.',
      );
    }
    return outcome;
  }
}
