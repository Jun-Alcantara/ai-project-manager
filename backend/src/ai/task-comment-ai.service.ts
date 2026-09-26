import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as fs from 'fs';
import { Project } from '../entities/project.entity';
import {
  KanbanTaskComment,
  type KanbanTaskCommentKind,
} from '../entities/kanban-task-comment.entity';
import {
  KanbanService,
  type CommentWithUser,
  type TaskWithDetails,
} from '../kanban/kanban.service';
import { AnthropicEngine } from './engine/anthropic.engine';
import {
  listDirectoryTool,
  readFileTool,
  readFilesTool,
  searchCodeTool,
} from './tools/file-tools';
import { listImportsTool } from './tools/list-imports.tool';
import { resolveWorkspaceRoot } from '../common/workspace-path';
import { checkoutTaskBranch, type RepoCheckout } from './workspace-git';
import { GitService } from '../git/git.service';
import { mentionsAi } from '../kanban/mentions';
import { RealtimeService } from '../events/realtime.service';
import { AiRunsService } from '../events/ai-runs.service';

/** Comments are read in a modal, not a terminal — a wall of text is unusable. */
const MAX_ANSWER_CHARS = 6000;

/** Enough thread for the question to make sense without blowing the context. */
const MAX_THREAD_COMMENTS = 12;

const SYSTEM_PROMPT = [
  'You are a senior engineer answering a question left in a comment on a',
  'kanban task. You are replying in that comment thread.',
  '',
  'You are READ-ONLY. You can inspect the checked-out repositories with your',
  'tools and nothing else. You cannot edit files, change the task, or run',
  'commands, so never claim or promise that you have. If the answer is that a',
  'change is needed, describe the change and where it goes — do not pretend to',
  'have made it.',
  '',
  'Ground every claim in the code you actually read. Cite files as',
  '`path/to/file.ts:42`. If the codebase does not answer the question, say so',
  'rather than guessing.',
  '',
  'Answer in GitHub-Flavored Markdown, and keep it to what was asked — a',
  'paragraph or two plus a short code block beats an essay. Do not open with a',
  'greeting or restate the question.',
].join('\n');

/**
 * The AI half of the kanban comment thread: it wakes up when a comment
 * mentions it, reads the repositories on the task's branch, and replies with
 * one comment of its own.
 */
@Injectable()
export class TaskCommentAiService {
  private readonly logger = new Logger(TaskCommentAiService.name);

  constructor(
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(KanbanTaskComment)
    private readonly commentRepo: Repository<KanbanTaskComment>,
    private readonly configService: ConfigService,
    private readonly kanbanService: KanbanService,
    private readonly gitService: GitService,
    private readonly realtime: RealtimeService,
    private readonly aiRuns: AiRunsService,
  ) {}

  /**
   * Starts a reply and returns as soon as the run is accepted. The answer
   * arrives on the board's stream, not on this response.
   *
   * The blocking version tied the answer to the browser tab that asked for it:
   * closing the card, reloading, or a proxy timing out all left a run whose
   * result nobody was told about. Now the only thing the caller waits for is
   * the checks — a missing mention, a missing workspace, a run already going —
   * which are the failures it can actually do something about.
   */
  async requestReply(
    projectId: string,
    boardId: string,
    taskId: string,
    userId: string,
  ): Promise<{ started: true }> {
    // Doubles as the access check: a non-member can't read the task either.
    const detail = await this.kanbanService.getTask(
      projectId,
      boardId,
      taskId,
      userId,
    );

    const question = [...detail.comments]
      .reverse()
      .find((c) => c.userId !== null);

    if (!question || !mentionsAi(question.content)) {
      throw new BadRequestException(
        'The most recent comment does not mention @ai.',
      );
    }

    if (!this.aiRuns.start(taskId)) {
      throw new BadRequestException(
        'The AI is already replying on this task. Wait for it to finish.',
      );
    }

    this.realtime.publishToBoard(boardId, { type: 'ai.started', taskId });

    // Deliberately not awaited: this is the whole point of the change. Every
    // exit path inside `run` finishes the flag and posts something to the
    // thread, so there is no way out of it that leaves the card spinning.
    void this.run(projectId, boardId, taskId, detail, question);

    return { started: true };
  }

  private async run(
    projectId: string,
    boardId: string,
    taskId: string,
    detail: TaskWithDetails,
    question: CommentWithUser,
  ): Promise<void> {
    try {
      const workspaceRoot = resolveWorkspaceRoot(
        this.configService.get<string>('WORKSPACE_ROOT'),
        projectId,
      );
      if (!fs.existsSync(workspaceRoot)) {
        throw new BadRequestException(
          'This project has no workspace yet. Clone its repositories first.',
        );
      }

      const checkouts = await checkoutTaskBranch(
        workspaceRoot,
        detail.task.branch,
        (origin) => this.gitService.authenticatedUrlForRemote(origin),
      );

      const project = await this.projectRepo.findOne({
        where: { id: projectId },
      });

      const answer = await this.ask(
        projectId,
        workspaceRoot,
        this.buildPrompt(
          detail,
          question,
          checkouts,
          project?.name ?? 'this project',
        ),
      );

      await this.post(boardId, taskId, answer, 'message', question);
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : 'The AI run failed unexpectedly.';
      this.logger.warn(`AI reply on task ${taskId} failed: ${reason}`);
      // Written into the thread rather than returned: nobody is holding a
      // response any more, and a failure the reader never sees is the bug
      // this replaced.
      await this.post(
        boardId,
        taskId,
        `The AI could not answer this one.\n\n${reason}`,
        'error',
        question,
      );
    } finally {
      this.aiRuns.finish(taskId);
      this.realtime.publishToBoard(boardId, { type: 'ai.finished', taskId });
    }
  }

  private async ask(
    projectId: string,
    workspaceRoot: string,
    prompt: string,
  ): Promise<string> {
    const apiKey =
      this.configService.get<string>('ANTHROPIC_API_KEY', '') ||
      this.configService.get<string>('DEEPSEEK_API_KEY', '');
    const engine = new AnthropicEngine({
      apiKey,
      baseUrl: this.configService.get<string>('ANTHROPIC_BASE_URL'),
      model: this.configService.get<string>('AI_MODEL', 'deepseek-v4-pro'),
      // Reading tools only. The write tools and the kanban tool are left out
      // on purpose: a mention answers a question, it does not edit the task.
      tools: [
        readFileTool,
        readFilesTool,
        listDirectoryTool,
        searchCodeTool,
        listImportsTool,
      ],
      workspaceRoot,
      projectId,
    });

    const answer = (await engine.generate(SYSTEM_PROMPT, prompt, [])).trim();
    if (!answer) {
      throw new BadRequestException('The AI returned an empty answer.');
    }

    return answer.length > MAX_ANSWER_CHARS
      ? `${answer.slice(0, MAX_ANSWER_CHARS)}\n\n_(truncated)_`
      : answer;
  }

  private buildPrompt(
    detail: TaskWithDetails,
    question: CommentWithUser,
    checkouts: RepoCheckout[],
    projectName: string,
  ): string {
    const { task } = detail;
    const parts: string[] = [
      `Project: ${projectName}`,
      `Task ${task.reference ?? task.id}: ${task.title}`,
    ];

    // Which branch the answer is about — the AI should not describe code from
    // a branch it isn't standing on.
    parts.push(
      '\n## Checked-out code\n' +
        checkouts
          .map((c) => {
            const where = c.repo === '.' ? 'workspace root' : c.repo;
            const note = c.error
              ? ` — ${c.error}`
              : c.matchedRequest
                ? ' (the task branch)'
                : ' (no task branch, so the default branch)';
            return `- ${where}: \`${c.branch ?? 'unknown'}\`${note}`;
          })
          .join('\n'),
    );

    if (task.description?.trim()) {
      parts.push(`\n## Business requirements\n${task.description.trim()}`);
    }
    if (task.technicalNotes?.trim()) {
      parts.push(`\n## Technical notes\n${task.technicalNotes.trim()}`);
    }
    if (task.acceptanceCriteria?.trim()) {
      parts.push(`\n## Acceptance criteria\n${task.acceptanceCriteria.trim()}`);
    }

    const thread = detail.comments.slice(-MAX_THREAD_COMMENTS);
    if (thread.length > 1) {
      parts.push(
        '\n## Comment thread (oldest first)\n' +
          thread
            .map((c) => {
              const who = c.user
                ? `${c.user.firstName} ${c.user.lastName}`
                : 'AI';
              return `**${who}:** ${c.content}`;
            })
            .join('\n\n'),
      );
    }

    parts.push(
      '\n## The comment addressed to you\n' +
        question.content.trim() +
        '\n\nReply to it as a comment on this task.',
    );

    return parts.join('\n');
  }

  /**
   * Where the answer goes in the thread: under the comment that asked, so a
   * question raised inside a conversation is answered inside it rather than at
   * the bottom of the card.
   *
   * A question that is itself a reply cannot be answered one level deeper —
   * that is the depth cap — so the answer becomes its sibling and stays in the
   * same conversation either way.
   */
  private placeAnswer(question: CommentWithUser): {
    parentCommentId: string | null;
    rootCommentId: string | null;
    depth: number;
  } {
    if (question.depth === 0) {
      return {
        parentCommentId: question.id,
        rootCommentId: question.rootCommentId ?? question.id,
        depth: 1,
      };
    }
    return {
      parentCommentId: question.parentCommentId,
      rootCommentId: question.rootCommentId,
      depth: question.depth,
    };
  }

  /** Saves what the run produced and puts it on the board's stream. */
  private async post(
    boardId: string,
    taskId: string,
    content: string,
    kind: KanbanTaskCommentKind,
    question: CommentWithUser,
  ): Promise<void> {
    const placement = this.placeAnswer(question);
    try {
      // agentName stays null: it names the MCP token a comment arrived
      // through, and this one never left the app.
      const saved = await this.commentRepo.save(
        this.commentRepo.create({
          taskId,
          userId: null,
          content,
          kind,
          ...placement,
        }),
      );
      this.logger.log(`Posted an AI ${kind} on task ${taskId}`);

      this.realtime.publishToBoard(boardId, {
        type: 'comment.created',
        taskId,
        comment: {
          id: saved.id,
          taskId: saved.taskId,
          parentCommentId: saved.parentCommentId,
          rootCommentId: saved.rootCommentId,
          depth: saved.depth,
          userId: null,
          agentName: null,
          content: saved.content,
          contentJson: null,
          kind: saved.kind,
          editedAt: null,
          createdAt: saved.createdAt,
          updatedAt: saved.updatedAt,
          user: null,
        },
      });
    } catch (err) {
      // Last resort. Nothing above can recover from this, and throwing here
      // would only escape into an unhandled rejection.
      this.logger.error(
        `Could not save the AI ${kind} on task ${taskId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
