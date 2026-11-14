import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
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
import { checkoutTaskBranch, type RepoCheckout } from './workspace-git';
import { BoardWorkspaceResolver } from '../projects/board-workspace-resolver';
import type { BoardWorkspace } from '../common/board-workspace';
import { GitService } from '../git/git.service';
import { mentionsAi } from '../kanban/mentions';
import { RealtimeService } from '../events/realtime.service';
import { AiRunsService } from '../events/ai-runs.service';

/** Comments are read in a modal, not a terminal — a wall of text is unusable. */
const MAX_ANSWER_CHARS = 6000;

/** Enough thread for the question to make sense without blowing the context. */
const MAX_THREAD_COMMENTS = 12;

/**
 * How far the answer may go looking before it has to be written.
 *
 * Unbounded, the model treats "read the code to find the truth" as licence to
 * read the whole repository: on a polyrepo it will spend a hundred turns and
 * then hand back the engine's out-of-turns stub instead of an answer. The last
 * few of these have no tools at all, so the run ends in a reply rather than in
 * one more search.
 */
const MAX_ANSWER_TURNS = 20;

const SYSTEM_PROMPT = [
  'You are answering a question left on a kanban card, in its comment thread.',
  '',
  'WHO YOU ARE TALKING TO. A client, a stakeholder, a project owner — the',
  'people who decide what gets built and who will never open the codebase.',
  'They care what the product does: what a person can do, what they see, what',
  'happens in a given situation. They do not care how it is built, and telling',
  'them is not being thorough, it is missing the question.',
  '',
  'Read the code to find out the truth, then say the truth in their language.',
  'The reading is how you know you are right; it is not what you write.',
  '',
  'NEVER in your answer: code of any kind, snippets or fenced blocks; class,',
  'method or constant names; table or column names; query fragments; file',
  'paths; framework vocabulary (controller, endpoint, migration, model, route,',
  'middleware, foreign key, nullable, API, database). No screenshots of the',
  'implementation in words.',
  '',
  'Translate instead. Not "the booking record keeps `practitioner_id` and the',
  'appointment rows keep their own" but "the booking remembers who it was',
  'assigned to, and so does each individual session — which is why changing',
  'one does not change the other".',
  '',
  'ANSWER IN BEHAVIOUR AND SCENARIOS. Walk through what actually happens: "If',
  'a client has no billing address, the invoice still generates, but the',
  'address block comes out empty." Where the answer depends on the situation,',
  'give the situations. A concrete case beats a general statement.',
  '',
  'CONFIRM WHAT IS TRUE TODAY. Be clear about which of these you are saying:',
  'what the product does right now, what it does not do, and what you could',
  'not determine. Say which, in plain words — "today it does X", "there is no',
  'way to do Y at the moment", "I could not tell from what I can see".',
  '',
  'Then ask them to confirm it. You are reading the code, which tells you what',
  'was built, not what people actually experience or what was agreed. End with',
  'a short question that checks your reading against theirs — whether what you',
  'described matches what they are seeing, or whether the case you assumed is',
  'the one they meant. Ask one question, not a list.',
  '',
  'DO NOT GUESS. If you could not find the answer, say so and say what would',
  'settle it. An honest "I could not confirm this" is worth more than a',
  'confident answer that turns out to be wrong — they will make a decision on',
  'what you tell them.',
  '',
  'If the thread you are in is an open question being decided, your job is to',
  'inform the decision, not to make it. Lay out what is true today and what',
  'each option would mean for the people using the product. The choice is',
  'theirs.',
  '',
  'YOU CHANGE NOTHING. You can only read. You cannot edit the product, the',
  'card, or anything else, so never say or imply that you have, and never',
  'promise to. If something needs changing, say what needs to be different',
  'from the user’s point of view.',
  '',
  'Answer in GitHub-Flavored Markdown. Keep it short — a paragraph or two,',
  'bullets where there are genuinely several cases. No greeting, no restating',
  'the question, no sign-off.',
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
    private readonly boardWorkspaces: BoardWorkspaceResolver,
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

    // The thread the answer is bound for, worked out here rather than left to
    // the client: it is the same rule `placeAnswer` uses, and the client
    // should not have to reimplement it to know where to show the spinner.
    const rootCommentId = question.rootCommentId ?? question.id;

    if (!this.aiRuns.start(taskId, rootCommentId)) {
      throw new BadRequestException(
        'The AI is already replying on this task. Wait for it to finish.',
      );
    }

    this.realtime.publishToBoard(boardId, {
      type: 'ai.started',
      taskId,
      rootCommentId,
    });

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
      // The board's own clones. Nothing cloned means "This board has no
      // repository cloned yet.", posted into the thread below.
      const workspace = await this.boardWorkspaces.requireClonedWorkspace(
        projectId,
        boardId,
      );

      // Each cloned repository folder on its own; the board root is not a
      // repository and is never checked out or cleaned.
      const checkouts = await checkoutTaskBranch(
        workspace.root,
        detail.task.branch,
        (origin) => this.gitService.authenticatedUrlForRemote(origin),
        workspace.clonedRepos.map((repo) => repo.folder!),
      );

      const project = await this.projectRepo.findOne({
        where: { id: projectId },
      });

      const answer = await this.ask(
        workspace,
        this.buildPrompt(
          detail,
          question,
          checkouts,
          workspace,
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
      this.realtime.publishToBoard(boardId, {
        type: 'ai.finished',
        taskId,
        rootCommentId: question.rootCommentId ?? question.id,
      });
    }
  }

  private async ask(
    workspace: BoardWorkspace,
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
      workspaceRoot: workspace.root,
      projectId: workspace.projectId,
      maxTurns: MAX_ANSWER_TURNS,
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
    workspace: BoardWorkspace,
    projectName: string,
  ): string {
    const { task } = detail;
    const parts: string[] = [
      `Project: ${projectName}`,
      `Board: ${workspace.boardName}`,
      `Task ${task.reference ?? task.id}: ${task.title}`,
    ];

    const fullNames = new Map(
      workspace.clonedRepos.map((repo) => [repo.folder, repo.fullName]),
    );
    const notCloned = workspace.repos.filter((repo) => !repo.cloned);

    // Which branch the answer is about — the AI should not describe code from
    // a branch it isn't standing on.
    parts.push(
      '\n## Checked-out code\n' +
        'The workspace root holds one folder per repository; every path is' +
        ' relative to the workspace root and starts with the folder.\n\n' +
        checkouts
          .map((c) => {
            const name = fullNames.get(c.repo);
            const where = name ? `\`./${c.repo}/\` (${name})` : c.repo;
            const note = c.error
              ? ` — ${c.error}`
              : c.matchedRequest
                ? ' (the task branch)'
                : ' (no task branch, so the default branch)';
            return `- ${where}: \`${c.branch ?? 'unknown'}\`${note}`;
          })
          .join('\n') +
        (notCloned.length > 0
          ? `\n\nLinked to the board but not cloned, so you cannot read them: ${notCloned
              .map((repo) => repo.fullName)
              .join(', ')}.`
          : ''),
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
        '\n\nReply to it as a comment on this card, written for whoever asked' +
        ' — not for a developer. The sections above are the card as they see' +
        ' it; the technical notes are there so you know what has been found' +
        ' already, not as a licence to answer in the same register.',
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
          // An answer in a thread, never an open question, so there is nothing
          // here to resolve.
          resolvedAt: null,
          resolvedByUserId: null,
          resolution: null,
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
