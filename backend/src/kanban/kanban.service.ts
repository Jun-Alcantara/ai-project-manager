import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Repository } from 'typeorm';
import { Project } from '../entities/project.entity';
import { User } from '../entities/user.entity';
import { KanbanBoard } from '../entities/kanban-board.entity';
import { BoardRepository } from '../entities/board-repository.entity';
import { Repository as RepoEntity } from '../entities/repository.entity';
import { KanbanColumn } from '../entities/kanban-column.entity';
import { KanbanTask } from '../entities/kanban-task.entity';
import {
  KanbanTaskComment,
  type KanbanTaskCommentKind,
} from '../entities/kanban-task-comment.entity';
import { KanbanTaskAssignee } from '../entities/kanban-task-assignee.entity';
import { KanbanTag } from '../entities/kanban-tag.entity';
import { KanbanTaskTag } from '../entities/kanban-task-tag.entity';
import { Notification } from '../entities/notification.entity';
import { TaskEmbeddingChunk } from '../entities/task-embedding-chunk.entity';
import { ProjectsService } from '../projects/projects.service';
import { BoardWorkspaces } from '../projects/board-workspaces';
import {
  applyBodyEdits,
  BodyPatchError,
  type BodyEdit,
  type BodyPatchResult,
} from './body-patch';
import {
  TaskEmbeddingService,
  type TaskEmbeddingStateView,
} from '../embeddings/task-embedding.service';
import {
  CreateBoardDto,
  UpdateBoardDto,
  CreateColumnDto,
  UpdateColumnDto,
  CreateTagDto,
  UpdateTagDto,
  CreateTaskDto,
  UpdateTaskDto,
  MoveTaskDto,
  TransferTaskDto,
  CreateTaskCommentDto,
  UpdateTaskCommentDto,
  OpenQuestionDto,
  SetBoardRepositoriesDto,
} from './dto/kanban.dto';
import { RealtimeService } from '../events/realtime.service';

/**
 * An open question as it reads in the thread it opens.
 *
 * The question is the first line and carries no heading, so the comment row
 * shows it whole in a collapsed thread. What it blocks and what the draft would
 * do by default follow underneath, where they inform the argument without
 * getting in the way of it.
 */
function formatOpenQuestion(question: OpenQuestionDto): string {
  const parts = [question.question.trim()];

  if (question.blocks?.trim()) {
    parts.push(`**Blocks:** ${question.blocks.trim()}`);
  }
  if (question.recommendation?.trim()) {
    parts.push(`**Suggested default:** ${question.recommendation.trim()}`);
  }

  return parts.join('\n\n');
}
import { AiRunsService } from '../events/ai-runs.service';
import { NotificationsService } from '../notifications/notifications.service';
import { mentionedUserIds, toExcerpt } from './mentions';

const POSITION_STEP = 1024;
const DEFAULT_COLUMNS = ['To Do', 'In Progress', 'Done'];

/** Enough initials to stay recognisable without turning into a sentence. */
const MAX_PREFIX_LENGTH = 5;
/** Used when a project name has no letters or digits to take initials from. */
const FALLBACK_PREFIX = 'TASK';

/**
 * How deep a comment thread is allowed to go: a comment can be answered, a
 * reply cannot. The columns behind it impose no limit at all, so raising this
 * is the only change a deeper thread needs on the write side.
 */
const MAX_COMMENT_DEPTH = 1;

/** The assignee fields safe to expose — never the raw User row. */
export interface TaskAssignee {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  /** Hex background for the initials avatar; null until one is drawn. */
  avatarColor: string | null;
}

/**
 * The blocking task, summarised. Enough to name it and link to its card
 * without the client having to fetch the task itself.
 */
export interface TaskBlocker {
  id: string;
  boardId: string;
  columnId: string;
  columnName: string;
  reference: string | null;
  title: string;
}

/**
 * A tag as a card wears it. The colour travels with the name because the chip
 * is drawn wherever the task is — a board that sent only ids would have every
 * client holding the board's tag list to render a card.
 */
export interface TaskTag {
  id: string;
  name: string;
  color: string;
}

export type TaskView = Omit<KanbanTask, 'blockedBy' | 'createdByUser'> & {
  /** Sorted by name. Empty when nobody is on the task. */
  assignees: TaskAssignee[];
  blockedBy: TaskBlocker | null;
  /** Sorted by name. Empty when the card is untagged. */
  tags: TaskTag[];
  /**
   * Who filed the ticket, resolved from `createdByUserId`. Null for a task
   * filed before the column existed, or by an account since deleted — the
   * card survives either, and says it does not know rather than guessing.
   */
  createdBy: TaskAssignee | null;
};

/**
 * The three bodies a task has, each paired with the block document it shadows.
 * A markdown-only writer — the AI tools, MCP — always nulls the block document
 * it writes past: that document is what the editor renders, and it is stale the
 * moment the text behind it moves.
 */
const TASK_BODY_FIELDS = {
  description: 'descriptionJson',
  technicalNotes: 'technicalNotesJson',
  acceptanceCriteria: 'acceptanceCriteriaJson',
} as const;

type TaskBodyField = keyof typeof TASK_BODY_FIELDS;

/** One option in the "Blocked By" picker: every task in the project. */
export interface ProjectTaskOption {
  id: string;
  boardId: string;
  boardName: string;
  columnId: string;
  columnName: string;
  parentTaskId: string | null;
  reference: string | null;
  title: string;
}

export type TaskWithSubtaskCount = TaskView & {
  subtaskCount: number;
  /** How many comments the card carries, so the board can show it unopened. */
  commentCount: number;
  /**
   * Questions raised on this ticket that nobody has settled yet — comments of
   * kind `open_question` with no `resolvedAt`. Counted from the thread and
   * only from the thread: a sentence in the description ending in a question
   * mark is somebody writing, not somebody blocked.
   */
  openQuestionCount: number;
};

export interface BoardWithContent extends KanbanBoard {
  columns: (KanbanColumn & { tasks: TaskWithSubtaskCount[] })[];
  /**
   * Every tag this board defines, in name order — the vocabulary, not just the
   * tags currently in use. It is what the tag picker on a card offers and what
   * the Manage Tags dialog edits, and both want the unused ones too.
   */
  tags: KanbanTag[];
}

/**
 * The six body fields a list never renders.
 *
 * `TaskView` carries all of them on every row because it is `Omit<KanbanTask,
 * …>` over the whole entity. One card's three bodies and their three block
 * documents dwarf everything else on it, and a project-wide read multiplies
 * that by every card in every board — so the overview sends the one thing the
 * list actually asks of them, which is whether a description exists at all.
 */
const OVERVIEW_OMITTED_BODIES = [
  'description',
  'descriptionJson',
  'technicalNotes',
  'technicalNotesJson',
  'acceptanceCriteria',
  'acceptanceCriteriaJson',
] as const;

/** One card on the project-wide list: everything but the bodies. */
export type ProjectTaskSummary = Omit<
  TaskWithSubtaskCount,
  (typeof OVERVIEW_OMITTED_BODIES)[number]
> & {
  /** Whether the card has a description, which is all the row shows of it. */
  hasDescription: boolean;
};

/**
 * One linked repository as the board settings picker reads it. `repository`
 * is the plain repository row; its git account is deliberately not loaded.
 */
export type BoardRepositoryView = Omit<BoardRepository, 'board'>;

export interface ProjectOverviewBoard extends KanbanBoard {
  /** In `position` order — the board's own workflow, left to right. */
  columns: KanbanColumn[];
  /** Every tag the board defines, in name order. */
  tags: KanbanTag[];
  /** Linked repository ids, in the board's `position` order. */
  repositoryIds: string[];
}

/**
 * A whole project's kanban in one payload.
 *
 * Tasks are flat rather than nested inside their column: the screen that reads
 * this groups them by board, status, assignee, tag or due date, and only one of
 * those five is the nesting a board uses.
 */
export interface ProjectOverview {
  boards: ProjectOverviewBoard[];
  /** Top-level cards only, across every board. Subtasks are counted, not sent. */
  tasks: ProjectTaskSummary[];
}

/** What a transfer actually did, as opposed to what the dialog forecast. */
export interface TransferResult {
  task: TaskView;
  /** Tag names re-applied from the destination board's own vocabulary. */
  tagsMatched: string[];
  /** Tag names the destination board does not define, so they were dropped. */
  tagsDropped: string[];
  subtasksMoved: number;
}

export interface TaskAncestor {
  id: string;
  title: string;
}

export interface TaskWithDetails {
  task: TaskView;
  comments: CommentWithUser[];
  subtasks: TaskWithSubtaskCount[];
  ancestors: TaskAncestor[];
  /**
   * Semantic-search indexing state, so the card knows whether to offer Embed or
   * Re-embed without a second request. Null when the task has never been
   * indexed.
   */
  embedding: TaskEmbeddingStateView | null;
  /**
   * Whether an AI reply is in flight right now. Sent on open so a reader who
   * arrives mid-run sees that an answer is coming, rather than only the tab
   * that asked for it.
   */
  aiReplyRunning: boolean;
  /**
   * The thread that in-flight answer is bound for, so the spinner appears
   * where the reply will, not at the foot of the card. Null when nothing is
   * running.
   */
  aiReplyThreadId: string | null;
}

export interface CommentWithUser {
  id: string;
  taskId: string;
  /** The comment this one answers, or null when it opens a thread. */
  parentCommentId: string | null;
  /** The comment that opened the thread — itself, for a top-level comment. */
  rootCommentId: string | null;
  /** 0 opens a thread, 1 answers one. Nothing deeper is accepted today. */
  depth: number;
  userId: string | null;
  /** Set when the comment came from an agent: the name of its MCP token. */
  agentName: string | null;
  content: string;
  /** The block tree behind the markdown, when one was stored. */
  contentJson: unknown[] | null;
  /**
   * `error` marks a note the AI left about why it could not answer;
   * `open_question` is something the draft could not settle, and is the only
   * kind that can be resolved.
   */
  kind: KanbanTaskCommentKind;
  /** When the author last edited the body, or null if they never did. */
  editedAt: Date | null;
  /** When an open question was settled, or null while it is still open. */
  resolvedAt: Date | null;
  resolvedByUserId: string | null;
  /** What the thread was taken to have agreed. Null until resolved. */
  resolution: string | null;
  createdAt: Date;
  updatedAt: Date;
  user: {
    id: string;
    firstName: string;
    lastName: string;
    avatarColor: string | null;
  } | null;
}

/**
 * Everything a link preview is allowed to say about a task. Deliberately
 * minimal — see `KanbanService.getTaskPreview` for why it is readable without
 * a session, and why nothing else belongs in here.
 */
export interface TaskPreview {
  reference: string | null;
  title: string;
  /** Plain-text lead-in from the description. Empty when there is none. */
  excerpt: string;
  boardName: string | null;
  projectName: string | null;
}

@Injectable()
export class KanbanService implements OnModuleInit {
  private readonly logger = new Logger(KanbanService.name);

  constructor(
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(KanbanBoard)
    private readonly boardRepo: Repository<KanbanBoard>,
    @InjectRepository(KanbanColumn)
    private readonly columnRepo: Repository<KanbanColumn>,
    @InjectRepository(KanbanTask)
    private readonly taskRepo: Repository<KanbanTask>,
    @InjectRepository(KanbanTaskComment)
    private readonly commentRepo: Repository<KanbanTaskComment>,
    @InjectRepository(KanbanTaskAssignee)
    private readonly taskAssigneeRepo: Repository<KanbanTaskAssignee>,
    @InjectRepository(KanbanTag)
    private readonly tagRepo: Repository<KanbanTag>,
    @InjectRepository(KanbanTaskTag)
    private readonly taskTagRepo: Repository<KanbanTaskTag>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly realtime: RealtimeService,
    private readonly aiRuns: AiRunsService,
    private readonly notifications: NotificationsService,
    private readonly projectsService: ProjectsService,
    private readonly taskEmbeddings: TaskEmbeddingService,
    private readonly dataSource: DataSource,
    // Last and optional so the specs' positional constructors stay valid.
    @Optional()
    private readonly boardClone?: BoardWorkspaces,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.backfillReferences();
    await this.clearAbandonedDrafts();
  }

  /**
   * A draft run lives in this process and nowhere else, so any card still
   * marked `drafting` at boot belongs to a process that is gone. Clearing the
   * mark turns it back into the ordinary card it already is — titled with the
   * note that was typed, which is the honest fallback.
   *
   * Deliberately not `failed`: nobody chose to stop these, and a banner
   * blaming a run for a deploy helps no one.
   */
  private async clearAbandonedDrafts(): Promise<void> {
    try {
      const { affected } = await this.taskRepo.update(
        { draftStatus: 'drafting' },
        { draftStatus: null },
      );
      if (affected) {
        this.logger.warn(
          `Cleared ${affected} task draft(s) left mid-run by a previous process`,
        );
      }
    } catch (err) {
      // Never stop the app booting over this: the cards are perfectly usable
      // with a stale mark, they just show a run that is not happening.
      this.logger.error(
        `Could not clear abandoned task drafts: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Every task predating references has none, and a lookup by reference would
   * miss it forever. Numbers them oldest-first within their project, once —
   * after the first run there is nothing left to select.
   *
   * "Missing" also covers a reference that does not parse, so a task numbered
   * by a broken build gets repaired rather than being stuck with a value no
   * one can quote.
   *
   * A failure here must not stop the app from booting: references are a
   * convenience, and the tasks are still reachable by id.
   */
  private async backfillReferences(): Promise<void> {
    try {
      const pending: { id: string; projectId: string }[] =
        await this.taskRepo.query(
          `SELECT t.id, b."projectId"
             FROM kanban_tasks t
             JOIN kanban_boards b ON b.id = t."boardId"
            WHERE t.reference IS NULL
               OR t.reference !~ '^[A-Z0-9]+-[0-9]{3,}$'
            ORDER BY b."projectId", t."createdAt" ASC, t.id ASC`,
        );
      if (pending.length === 0) return;

      await this.resetUnusedCounters([
        ...new Set(pending.map((row) => row.projectId)),
      ]);
      for (const row of pending) {
        const reference = await this.nextReference(row.projectId);
        if (!reference) continue;
        await this.taskRepo.update({ id: row.id }, { reference });
      }
      this.logger.log(`Assigned references to ${pending.length} tasks`);
    } catch (error) {
      this.logger.warn(
        `Could not backfill task references: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Rewinds the counter of any project that has spent numbers without ever
   * ending up with a usable reference, so its first real task is 001 rather
   * than continuing from a failed run. Only touches projects where nothing
   * valid was issued, so no live reference can be handed out twice.
   */
  private async resetUnusedCounters(projectIds: string[]): Promise<void> {
    if (projectIds.length === 0) return;
    await this.projectRepo.query(
      `UPDATE projects p
          SET "taskSequence" = 0, "taskPrefix" = NULL
        WHERE p.id = ANY($1)
          AND p."taskSequence" > 0
          AND NOT EXISTS (
            SELECT 1
              FROM kanban_tasks t
              JOIN kanban_boards b ON b.id = t."boardId"
             WHERE b."projectId" = p.id
               AND t.reference ~ '^[A-Z0-9]+-[0-9]{3,}$'
          )`,
      [projectIds],
    );
  }

  /**
   * The project's initials: "Academe Portal - RFID Attendance System" → APRAS.
   * One letter per word, so an acronym already in the name contributes one
   * letter like any other word.
   */
  private derivePrefix(name: string): string {
    const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
    const initials = words.map((word) => word[0].toUpperCase()).join('');
    // A one-word name ("AcademePortal") would give a single letter, which is
    // no use as an id — take the start of the word itself instead.
    const prefix =
      initials.length >= 2 ? initials : (words[0] ?? '').toUpperCase();
    return prefix.slice(0, MAX_PREFIX_LENGTH) || FALLBACK_PREFIX;
  }

  /**
   * Hands out the next reference for a project — APRAS-001, APRAS-002.
   *
   * The increment is a single UPDATE ... RETURNING so two tasks created at the
   * same moment can never be handed the same number. `COALESCE` freezes the
   * prefix on first use: it is derived from today's project name, and a rename
   * tomorrow leaves already-issued references alone.
   */
  private async nextReference(projectId: string): Promise<string | null> {
    const project = await this.projectRepo.findOne({
      where: { id: projectId },
    });
    if (!project) return null;

    // Wrapped in a CTE so the statement TypeORM sees is a SELECT: a bare
    // `UPDATE ... RETURNING` comes back as [rows, count] rather than rows, and
    // reading it the wrong way silently yields "undefined-undefined".
    const rows: unknown = await this.projectRepo.query(
      `WITH bumped AS (
         UPDATE projects
            SET "taskPrefix" = COALESCE("taskPrefix", $2),
                "taskSequence" = "taskSequence" + 1
          WHERE id = $1
      RETURNING "taskPrefix", "taskSequence"
       )
       SELECT "taskPrefix", "taskSequence" FROM bumped`,
      [projectId, this.derivePrefix(project.name)],
    );
    const row = (Array.isArray(rows) ? rows[0] : null) as {
      taskPrefix?: string;
      taskSequence?: number;
    } | null;
    // Rather than hand back a malformed reference that would then need
    // repairing, hand back none — the task is still reachable by id.
    if (!row?.taskPrefix || typeof row.taskSequence !== 'number') {
      this.logger.warn(
        `Could not allocate a task reference for project ${projectId}`,
      );
      return null;
    }
    return `${row.taskPrefix}-${String(row.taskSequence).padStart(3, '0')}`;
  }

  /** Resolves the projectId a board belongs to, for reference allocation. */
  private async projectIdOfBoard(boardId: string): Promise<string> {
    const board = await this.boardRepo.findOne({ where: { id: boardId } });
    if (!board) throw new NotFoundException('Board not found');
    return board.projectId;
  }

  /**
   * Finds a task by its human-readable reference anywhere in the project —
   * the caller quoting APRAS-001 has no idea which board it sits on.
   */
  private async findTaskByReference(
    projectId: string,
    reference: string,
  ): Promise<KanbanTask> {
    const task = await this.taskRepo
      .createQueryBuilder('task')
      .innerJoin(KanbanBoard, 'board', 'board.id = task.boardId')
      .where('board.projectId = :projectId', { projectId })
      .andWhere('UPPER(task.reference) = :reference', {
        reference: reference.trim().toUpperCase(),
      })
      .getOne();
    if (!task) {
      throw new NotFoundException(
        `No task with reference ${reference} in this project`,
      );
    }
    return task;
  }

  /**
   * Resolves the assignees of every task, keyed by *task* id.
   *
   * Two queries for any number of tasks, not one per task: the join rows first,
   * then the users they name. Keeping it batched is the whole point — a board
   * renders a few hundred cards, and a per-task lookup here is what turns a
   * board load into a few hundred round trips.
   */
  private async loadAssignees(
    tasks: KanbanTask[],
  ): Promise<Map<string, TaskAssignee[]>> {
    const taskIds = tasks.map((task) => task.id);
    if (taskIds.length === 0) return new Map();

    const rows = await this.taskAssigneeRepo.find({
      where: { taskId: In(taskIds) },
    });
    if (rows.length === 0) return new Map();

    const users = await this.userRepo.find({
      where: { id: In([...new Set(rows.map((row) => row.userId))]) },
    });
    const byId = new Map(
      users.map((user) => [
        user.id,
        {
          id: user.id,
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          avatarColor: user.avatarColor,
        },
      ]),
    );

    const byTask = new Map<string, TaskAssignee[]>();
    for (const row of rows) {
      const user = byId.get(row.userId);
      // A join row whose user vanished. The FK cascades, so this should not
      // happen — but dropping it beats rendering a hole in the avatar row.
      if (!user) continue;
      const list = byTask.get(row.taskId);
      if (list) list.push(user);
      else byTask.set(row.taskId, [user]);
    }

    // Sorted by name, not by when the row was written. `setAssignees` inserts
    // a whole list in one statement, so every row of one save shares a single
    // `now()` and createdAt cannot order them. Name ordering is stable across
    // loads, which is what stops the avatars on a card from shuffling.
    for (const list of byTask.values()) {
      list.sort((a, b) =>
        `${a.firstName} ${a.lastName}`.localeCompare(
          `${b.firstName} ${b.lastName}`,
        ),
      );
    }
    return byTask;
  }

  /**
   * Replaces a task's assignees wholesale.
   *
   * Delete-then-insert rather than a diff: the lists are tiny, and computing
   * the difference buys nothing but a chance to get it wrong. Callers have
   * already validated membership through `assertAssignable`.
   */
  private async setAssignees(taskId: string, userIds: string[]): Promise<void> {
    await this.taskAssigneeRepo.delete({ taskId });
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return;
    await this.taskAssigneeRepo.insert(
      unique.map((userId) => ({ taskId, userId })),
    );
  }

  /**
   * Every task's tags in two queries, keyed by task id. Batched for the same
   * reason `loadAssignees` is: a board renders a few hundred cards, and a
   * lookup per card is what turns one board load into a few hundred of them.
   */
  private async loadTags(tasks: KanbanTask[]): Promise<Map<string, TaskTag[]>> {
    const taskIds = tasks.map((task) => task.id);
    if (taskIds.length === 0) return new Map();

    const rows = await this.taskTagRepo.find({
      where: { taskId: In(taskIds) },
    });
    if (rows.length === 0) return new Map();

    const tags = await this.tagRepo.find({
      where: { id: In([...new Set(rows.map((row) => row.tagId))]) },
    });
    const byId = new Map(
      tags.map((tag) => [
        tag.id,
        { id: tag.id, name: tag.name, color: tag.color },
      ]),
    );

    const byTask = new Map<string, TaskTag[]>();
    for (const row of rows) {
      const tag = byId.get(row.tagId);
      // The FK cascades, so a join row outliving its tag should not happen —
      // but dropping it beats rendering a chip with no name on it.
      if (!tag) continue;
      const list = byTask.get(row.taskId);
      if (list) list.push(tag);
      else byTask.set(row.taskId, [tag]);
    }

    // By name, not by when the row was written: `setTags` inserts a whole list
    // in one statement, so every row of one save shares a single `now()`. Name
    // ordering is what stops the chips on a card from shuffling between loads.
    for (const list of byTask.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name));
    }
    return byTask;
  }

  /**
   * The person who filed each task, in one query, keyed by task id.
   *
   * Batched like the assignees for the same reason, and trimmed to the same
   * shape — a creator and an assignee are rendered identically, so sending two
   * different views of a person would only invite them to drift.
   */
  private async loadCreators(
    tasks: KanbanTask[],
  ): Promise<Map<string, TaskAssignee>> {
    const userIds = [
      ...new Set(
        tasks
          .map((task) => task.createdByUserId)
          .filter((id): id is string => !!id),
      ),
    ];
    if (userIds.length === 0) return new Map();

    const users = await this.userRepo.find({ where: { id: In(userIds) } });
    const byId = new Map(
      users.map((user) => [
        user.id,
        {
          id: user.id,
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          avatarColor: user.avatarColor,
        },
      ]),
    );

    const byTask = new Map<string, TaskAssignee>();
    for (const task of tasks) {
      const user = task.createdByUserId
        ? byId.get(task.createdByUserId)
        : undefined;
      if (user) byTask.set(task.id, user);
    }
    return byTask;
  }

  /**
   * Replaces a task's tags wholesale. Delete-then-insert, like `setAssignees`
   * and for the same reason: the lists are tiny and a diff buys nothing but a
   * chance to get it wrong.
   */
  private async setTags(taskId: string, tagIds: string[]): Promise<void> {
    await this.taskTagRepo.delete({ taskId });
    const unique = [...new Set(tagIds)];
    if (unique.length === 0) return;
    await this.taskTagRepo.insert(unique.map((tagId) => ({ taskId, tagId })));
  }

  /**
   * A card may only wear tags its own board defines. Tags are board-scoped, so
   * one borrowed from another board would render on a card whose Manage Tags
   * dialog cannot see it — unremovable without opening the other board.
   */
  private async assertTagsAllowed(
    boardId: string,
    tagIds: string[] | undefined,
  ): Promise<void> {
    if (!tagIds?.length) return;
    const unique = [...new Set(tagIds)];
    const found = await this.tagRepo.count({
      where: { boardId, id: In(unique) },
    });
    if (found !== unique.length) {
      throw new BadRequestException(
        'A task can only carry tags defined on its own board',
      );
    }
  }

  /** Summarises the blocker of each task in one round trip, keyed by task id. */
  private async loadBlockers(
    tasks: KanbanTask[],
  ): Promise<Map<string, TaskBlocker>> {
    const ids = [
      ...new Set(
        tasks
          .map((task) => task.blockedByTaskId)
          .filter((id): id is string => !!id),
      ),
    ];
    if (ids.length === 0) return new Map();

    const blockers = await this.taskRepo.find({ where: { id: In(ids) } });
    // The column is what says whether the blocker is done, so it is worth the
    // second query rather than leaving the client to guess.
    const columns = await this.columnRepo.find({
      where: { id: In([...new Set(blockers.map((b) => b.columnId))]) },
    });
    const columnNames = new Map(columns.map((c) => [c.id, c.name]));
    return new Map(
      blockers.map((blocker) => [
        blocker.id,
        {
          id: blocker.id,
          boardId: blocker.boardId,
          columnId: blocker.columnId,
          columnName: columnNames.get(blocker.columnId) ?? '',
          reference: blocker.reference,
          title: blocker.title,
        },
      ]),
    );
  }

  private toTaskView(
    task: KanbanTask,
    assignees: Map<string, TaskAssignee[]>,
    blockers: Map<string, TaskBlocker>,
    tags: Map<string, TaskTag[]>,
    creators: Map<string, TaskAssignee>,
  ): TaskView {
    // Drop the relation properties so neither a whole blocking task nor a whole
    // User row can ride along in the response. Assignees and tags need no such
    // guard — the entity deliberately has no relation property for either, and
    // the maps hold trimmed views already.
    // Both names exist only to be left behind by the rest spread, which is
    // what the rule below would otherwise flag.
    /* eslint-disable @typescript-eslint/no-unused-vars */
    const {
      blockedBy: _blockedBy,
      createdByUser: _createdByUser,
      ...rest
    } = task;
    /* eslint-enable @typescript-eslint/no-unused-vars */
    return {
      ...rest,
      assignees: assignees.get(task.id) ?? [],
      blockedBy: task.blockedByTaskId
        ? (blockers.get(task.blockedByTaskId) ?? null)
        : null,
      tags: tags.get(task.id) ?? [],
      createdBy: creators.get(task.id) ?? null,
    };
  }

  private async toTaskViews(tasks: KanbanTask[]): Promise<TaskView[]> {
    const [assignees, blockers, tags, creators] = await Promise.all([
      this.loadAssignees(tasks),
      this.loadBlockers(tasks),
      this.loadTags(tasks),
      this.loadCreators(tasks),
    ]);
    return tasks.map((task) =>
      this.toTaskView(task, assignees, blockers, tags, creators),
    );
  }

  /**
   * Assignment is restricted to project members: anyone else could not open
   * the task they were assigned to.
   */
  private async assertAssignable(
    projectId: string,
    assigneeUserIds: string[] | undefined,
  ): Promise<void> {
    if (!assigneeUserIds?.length) return;
    // Checked in parallel rather than in a loop: these are independent lookups
    // and a list of five would otherwise be five sequential round trips.
    const roles = await Promise.all(
      [...new Set(assigneeUserIds)].map((userId) =>
        this.projectsService.getRole(projectId, userId),
      ),
    );
    if (roles.some((role) => !role)) {
      throw new BadRequestException(
        'Only members of this project can be assigned to a task',
      );
    }
  }

  /**
   * A dependency may point at any task in the project, so the check is against
   * the project rather than the board — but never outside it, or a task could
   * be held up by something its viewers cannot see.
   */
  private async assertBlockerAllowed(
    projectId: string,
    taskId: string,
    blockedByTaskId: string | null | undefined,
  ): Promise<void> {
    if (!blockedByTaskId) return;
    if (blockedByTaskId === taskId) {
      throw new BadRequestException('A task cannot be blocked by itself');
    }

    const blocker = await this.taskRepo
      .createQueryBuilder('task')
      .innerJoin(KanbanBoard, 'board', 'board.id = task.boardId')
      .where('board.projectId = :projectId', { projectId })
      .andWhere('task.id = :blockedByTaskId', { blockedByTaskId })
      .getOne();
    if (!blocker) {
      throw new BadRequestException(
        'A task can only be blocked by another task in the same project',
      );
    }

    // A → B → A leaves both tasks waiting on each other forever, so the whole
    // chain above the proposed blocker is walked before accepting it. `seen`
    // starts with the task itself: reaching it again is the cycle. It also
    // stops an already-corrupt chain from spinning here.
    const rows: { id: string; blockedByTaskId: string | null }[] =
      await this.taskRepo.query(
        `SELECT t.id, t."blockedByTaskId"
           FROM kanban_tasks t
           JOIN kanban_boards b ON b.id = t."boardId"
          WHERE b."projectId" = $1`,
        [projectId],
      );
    const blockedBy = new Map(rows.map((row) => [row.id, row.blockedByTaskId]));
    const seen = new Set<string>([taskId]);
    let cursor: string | null = blockedByTaskId;
    while (cursor) {
      if (seen.has(cursor)) {
        throw new BadRequestException(
          'That would create a circular dependency between tasks',
        );
      }
      seen.add(cursor);
      cursor = blockedBy.get(cursor) ?? null;
    }
  }

  /**
   * Every task in the project, across every board — what the "Blocked By"
   * picker offers. Flat and summarised: the picker needs a label and a way to
   * group, not the bodies.
   */
  async listProjectTasks(
    projectId: string,
    userId: string,
  ): Promise<ProjectTaskOption[]> {
    await this.projectsService.findOne(projectId, userId);
    return this.taskRepo
      .createQueryBuilder('task')
      .innerJoin(KanbanBoard, 'board', 'board.id = task.boardId')
      .innerJoin(KanbanColumn, 'column', 'column.id = task.columnId')
      .where('board.projectId = :projectId', { projectId })
      .orderBy('board.createdAt', 'ASC')
      .addOrderBy('column.position', 'ASC')
      .addOrderBy('task.position', 'ASC')
      .select([
        'task.id AS id',
        'task.boardId AS "boardId"',
        'board.name AS "boardName"',
        'task.columnId AS "columnId"',
        'column.name AS "columnName"',
        'task.parentTaskId AS "parentTaskId"',
        'task.reference AS reference',
        'task.title AS title',
      ])
      .getRawMany<ProjectTaskOption>();
  }

  async listBoards(projectId: string, userId: string): Promise<KanbanBoard[]> {
    await this.projectsService.findOne(projectId, userId);
    return this.boardRepo.find({
      where: { projectId },
      order: { createdAt: 'ASC' },
    });
  }

  async createBoard(
    projectId: string,
    dto: CreateBoardDto,
    userId: string,
  ): Promise<KanbanBoard> {
    await this.projectsService.findOne(projectId, userId);
    const board = await this.boardRepo.save(
      this.boardRepo.create({
        projectId,
        name: dto.name,
        description: dto.description ?? null,
      }),
    );
    const columns = DEFAULT_COLUMNS.map((name, index) =>
      this.columnRepo.create({
        boardId: board.id,
        name,
        position: (index + 1) * POSITION_STEP,
      }),
    );
    await this.columnRepo.save(columns);
    return board;
  }

  /**
   * Just the board's identity, access-checked. getBoard loads every column and
   * task, which is far more than a caller that only needs the name should pay
   * for — the chat's page context, for one.
   */
  async getBoardSummary(
    projectId: string,
    boardId: string,
    userId: string,
  ): Promise<{ id: string; name: string }> {
    const board = await this.findBoard(projectId, boardId, userId);
    return { id: board.id, name: board.name };
  }

  async getBoard(
    projectId: string,
    boardId: string,
    userId: string,
  ): Promise<BoardWithContent> {
    const board = await this.findBoard(projectId, boardId, userId);
    const columns = await this.columnRepo.find({
      where: { boardId },
      order: { position: 'ASC' },
    });
    const tasks = await this.taskRepo.find({
      where: { boardId },
      order: { position: 'ASC' },
    });
    const withCounts = await this.withSubtaskCounts(tasks);
    return {
      ...board,
      columns: columns.map((column) => ({
        ...column,
        // Subtasks live inside their parent, not as standalone cards on the board.
        tasks: withCounts.filter(
          (task) => task.columnId === column.id && !task.parentTaskId,
        ),
      })),
      // Read straight from the repository rather than through `listTags`, which
      // would call `findBoard` a second time — the project, the membership and
      // the board, all looked up again on the most-visited route in the module.
      tags: await this.tagRepo.find({
        where: { boardId },
        order: { name: 'ASC' },
      }),
    };
  }

  /**
   * Every board, column, tag and top-level card in one project, in one request.
   *
   * The alternative is one `getBoard` per board, and each of those pays the
   * project + membership + board lookup on top of its own four reads — so the
   * cost of a project kanban home would climb with the number of boards on a
   * screen that exists precisely to show all of them at once. This is a fixed
   * five reads however many boards there are.
   */
  async getProjectOverview(
    projectId: string,
    userId: string,
  ): Promise<ProjectOverview> {
    // The one membership check the whole payload rests on, same as
    // `listProjectTasks`: every board below is filtered to this project.
    await this.projectsService.findOne(projectId, userId);

    const boards = await this.boardRepo.find({
      where: { projectId },
      order: { createdAt: 'ASC' },
    });
    if (boards.length === 0) return { boards: [], tasks: [] };

    const boardIds = boards.map((board) => board.id);
    const [columns, tags, tasks, repositoryLinks] = await Promise.all([
      this.columnRepo.find({
        where: { boardId: In(boardIds) },
        order: { position: 'ASC' },
      }),
      this.tagRepo.find({
        where: { boardId: In(boardIds) },
        order: { name: 'ASC' },
      }),
      this.taskRepo.find({
        where: { boardId: In(boardIds) },
        order: { position: 'ASC' },
      }),
      this.dataSource.getRepository(BoardRepository).find({
        select: { boardId: true, repositoryId: true },
        where: { boardId: In(boardIds) },
        order: { position: 'ASC', createdAt: 'ASC' },
      }),
    ]);

    // Counted against the whole set, subtasks included: `withSubtaskCounts`
    // derives how many children a card has from the array it is handed, so
    // filtering the subtasks out first would report every count as zero. Filter
    // after, exactly as `getBoard` does — and for the same reason there is no
    // `take()` anywhere in here, since a cut that lands between a parent and a
    // child would undercount it silently.
    const counted = await this.withSubtaskCounts(tasks);

    return {
      boards: boards.map((board) => ({
        ...board,
        columns: columns.filter((column) => column.boardId === board.id),
        tags: tags.filter((tag) => tag.boardId === board.id),
        repositoryIds: repositoryLinks
          .filter((link) => link.boardId === board.id)
          .map((link) => link.repositoryId),
      })),
      tasks: counted
        .filter((task) => !task.parentTaskId)
        .map((task) => this.toProjectTaskSummary(task)),
    };
  }

  /** Drops the bodies and keeps the one bit of them a row renders. */
  private toProjectTaskSummary(task: TaskWithSubtaskCount): ProjectTaskSummary {
    const summary = { ...task, hasDescription: !!task.description };
    for (const field of OVERVIEW_OMITTED_BODIES) {
      delete (summary as Partial<TaskWithSubtaskCount>)[field];
    }
    return summary;
  }

  /**
   * The board's tag vocabulary, in name order. Ordered by name rather than by
   * creation so the Manage Tags list and the picker on a card read the same
   * way, and so a tag does not move when it is renamed back.
   */
  async listTags(
    projectId: string,
    boardId: string,
    userId: string,
  ): Promise<KanbanTag[]> {
    await this.findBoard(projectId, boardId, userId);
    return this.tagRepo.find({ where: { boardId }, order: { name: 'ASC' } });
  }

  async createTag(
    projectId: string,
    boardId: string,
    dto: CreateTagDto,
    userId: string,
  ): Promise<KanbanTag> {
    await this.findBoard(projectId, boardId, userId);
    await this.assertTagNameFree(boardId, dto.name, null);
    return this.tagRepo.save(
      this.tagRepo.create({
        boardId,
        name: dto.name.trim(),
        color: dto.color,
      }),
    );
  }

  async updateTag(
    projectId: string,
    boardId: string,
    tagId: string,
    dto: UpdateTagDto,
    userId: string,
  ): Promise<KanbanTag> {
    await this.findBoard(projectId, boardId, userId);
    const tag = await this.findTag(boardId, tagId);
    if (dto.name !== undefined) {
      await this.assertTagNameFree(boardId, dto.name, tagId);
      tag.name = dto.name.trim();
    }
    if (dto.color !== undefined) tag.color = dto.color;
    return this.tagRepo.save(tag);
  }

  /**
   * Deleting a tag takes it off every card that wore it — the join rows cascade
   * on the foreign key. That is the intent rather than a side effect: a tag the
   * board has retired should not linger as an unremovable chip.
   */
  async removeTag(
    projectId: string,
    boardId: string,
    tagId: string,
    userId: string,
  ): Promise<void> {
    await this.findBoard(projectId, boardId, userId);
    const tag = await this.findTag(boardId, tagId);
    await this.tagRepo.remove(tag);
  }

  private async findTag(boardId: string, tagId: string): Promise<KanbanTag> {
    const tag = await this.tagRepo.findOne({ where: { id: tagId, boardId } });
    if (!tag) throw new NotFoundException('Tag not found');
    return tag;
  }

  /**
   * Checked here as well as by the unique constraint: the constraint would
   * surface as a 500, and "Bug already exists on this board" is the answer the
   * dialog needs. Compared case-insensitively — "bug" and "Bug" are the same
   * tag to a reader, whatever the index thinks.
   */
  private async assertTagNameFree(
    boardId: string,
    name: string,
    exceptTagId: string | null,
  ): Promise<void> {
    const clash = await this.tagRepo
      .createQueryBuilder('tag')
      .where('tag.boardId = :boardId', { boardId })
      .andWhere('LOWER(tag.name) = LOWER(:name)', { name: name.trim() })
      .andWhere(exceptTagId ? 'tag.id != :exceptTagId' : '1 = 1', {
        exceptTagId,
      })
      .getOne();
    if (clash) {
      throw new BadRequestException(
        `A tag called "${clash.name}" already exists on this board`,
      );
    }
  }

  /**
   * Nesting is capped at one level: a task has subtasks, a subtask has none.
   * Deeper trees make "the task" ambiguous for both the UI and the AI tools.
   */
  private assertCanHaveSubtasks(parent: KanbanTask): void {
    if (parent.parentTaskId) {
      throw new BadRequestException(
        'A subtask cannot have subtasks of its own — nesting is limited to one level.',
      );
    }
  }

  /**
   * Annotates each task with its assignee, how many direct children it has, and
   * how many comments are on it — the last so the board can mark the cards
   * carrying a conversation without opening any of them.
   */
  private async withSubtaskCounts(
    tasks: KanbanTask[],
  ): Promise<TaskWithSubtaskCount[]> {
    const counts = new Map<string, number>();
    for (const task of tasks) {
      if (!task.parentTaskId) continue;
      counts.set(task.parentTaskId, (counts.get(task.parentTaskId) ?? 0) + 1);
    }
    const [views, commentCounts, openQuestionCounts] = await Promise.all([
      this.toTaskViews(tasks),
      this.countCommentsByTask(tasks.map((t) => t.id)),
      this.countOpenQuestionsByTask(tasks.map((t) => t.id)),
    ]);
    return views.map((task) => ({
      ...task,
      subtaskCount: counts.get(task.id) ?? 0,
      commentCount: commentCounts.get(task.id) ?? 0,
      openQuestionCount: openQuestionCounts.get(task.id) ?? 0,
    }));
  }

  /**
   * Unsettled questions per task, in one grouped count for the whole board —
   * same shape and same reason as `countCommentsByTask`.
   *
   * The `WHERE` here is exactly the partial index
   * `IDX_kanban_task_comments_open_questions` covers, so this stays a cheap
   * index-only scan however long the comment table gets.
   */
  private async countOpenQuestionsByTask(
    taskIds: string[],
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (taskIds.length === 0) return counts;

    const rows = await this.commentRepo
      .createQueryBuilder('comment')
      .select('comment.taskId', 'taskId')
      .addSelect('COUNT(*)', 'count')
      .where('comment.taskId IN (:...taskIds)', { taskIds })
      .andWhere('comment.kind = :kind', { kind: 'open_question' })
      // Resolved questions are history, not something to flag on the board.
      .andWhere('comment.resolvedAt IS NULL')
      .groupBy('comment.taskId')
      .getRawMany<{ taskId: string; count: string }>();

    for (const row of rows) {
      counts.set(row.taskId, Number(row.count));
    }
    return counts;
  }

  /**
   * One grouped count for the whole board rather than a query per card — this
   * runs on every board load, and a column of thirty tasks would otherwise be
   * thirty round trips.
   */
  private async countCommentsByTask(
    taskIds: string[],
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (taskIds.length === 0) return counts;

    const rows = await this.commentRepo
      .createQueryBuilder('comment')
      .select('comment.taskId', 'taskId')
      .addSelect('COUNT(*)', 'count')
      .where('comment.taskId IN (:...taskIds)', { taskIds })
      .groupBy('comment.taskId')
      .getRawMany<{ taskId: string; count: string }>();

    for (const row of rows) {
      counts.set(row.taskId, Number(row.count));
    }
    return counts;
  }

  async updateBoard(
    projectId: string,
    boardId: string,
    dto: UpdateBoardDto,
    userId: string,
  ): Promise<KanbanBoard> {
    const board = await this.findBoard(projectId, boardId, userId);
    Object.assign(board, dto);
    return this.boardRepo.save(board);
  }

  async removeBoard(
    projectId: string,
    boardId: string,
    userId: string,
  ): Promise<void> {
    const board = await this.findBoard(projectId, boardId, userId);
    await this.boardRepo.remove(board);
    // Cancels its clone and deletes <base>/boards/<boardId>; logs, never throws.
    await this.boardClone?.removeBoardWorkspace(boardId);
  }

  /** The board's linked repositories, in `position` order. Any member may read. */
  async listBoardRepositories(
    projectId: string,
    boardId: string,
    userId: string,
  ): Promise<BoardRepositoryView[]> {
    await this.findBoard(projectId, boardId, userId);
    return this.loadBoardRepositories(boardId);
  }

  /**
   * Replaces the board's repository set with `repositoryIds`, in that order.
   *
   * Owner-only, the same rule as the project-level `setRepositories`. A
   * repository must belong to one of the caller's own git accounts — also the
   * project-level rule — with one exception: a repository already on this
   * board may stay. Without it, an owner could not reorder or trim a set that
   * was backfilled from, or linked by, another owner's account.
   */
  async setBoardRepositories(
    projectId: string,
    boardId: string,
    dto: SetBoardRepositoriesDto,
    userId: string,
  ): Promise<BoardRepositoryView[]> {
    await this.projectsService.findOneAsOwner(projectId, userId);
    const board = await this.boardRepo.findOne({
      where: { id: boardId, projectId },
    });
    if (!board) {
      throw new NotFoundException('Board not found');
    }

    const linkRepo = this.dataSource.getRepository(BoardRepository);
    const ids = dto.repositoryIds;
    const current = await linkRepo.find({
      select: { repositoryId: true },
      where: { boardId },
    });
    const alreadyLinked = new Set(current.map((link) => link.repositoryId));
    if (ids.length > 0) {
      const repositories = await this.dataSource
        .getRepository(RepoEntity)
        .find({
          where: { id: In(ids) },
          relations: { gitAccount: true },
        });
      for (const id of ids) {
        const repo = repositories.find((r) => r.id === id);
        const allowed =
          !!repo &&
          (repo.gitAccount?.userId === userId || alreadyLinked.has(id));
        if (!allowed) {
          throw new BadRequestException(
            'One or more repositories are invalid or not accessible.',
          );
        }
      }
    }

    await this.dataSource.transaction(async (manager) => {
      // Locks the board row so two saves at once queue up instead of racing
      // each other's delete into a unique violation.
      const locked = await manager.getRepository(KanbanBoard).findOne({
        where: { id: boardId, projectId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) {
        throw new NotFoundException('Board not found');
      }
      const links = manager.getRepository(BoardRepository);
      await links.delete({ boardId });
      if (ids.length > 0) {
        await links.insert(
          ids.map((repositoryId, position) => ({
            boardId,
            repositoryId,
            position,
          })),
        );
      }
    });

    // A changed set (membership, not order) re-clones the board in the
    // background; the owner check above is what `POST .../clone` demands too.
    // Emptying the set removes the old clone rather than leave it stale.
    const next = new Set(ids);
    const changed =
      next.size !== alreadyLinked.size ||
      [...next].some((id) => !alreadyLinked.has(id));
    if (changed && this.boardClone) {
      if (next.size > 0) {
        this.boardClone.startClone(projectId, boardId).catch((err) => {
          this.logger.warn(
            `Could not start the clone for board ${boardId}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        });
      } else {
        void this.boardClone.removeBoardWorkspace(boardId);
      }
    }

    return this.loadBoardRepositories(boardId);
  }

  private loadBoardRepositories(
    boardId: string,
  ): Promise<BoardRepositoryView[]> {
    // `repository` only — never `gitAccount`, whose row carries the encrypted
    // access tokens.
    return this.dataSource.getRepository(BoardRepository).find({
      where: { boardId },
      relations: { repository: true },
      order: { position: 'ASC', createdAt: 'ASC' },
    });
  }

  async createColumn(
    projectId: string,
    boardId: string,
    dto: CreateColumnDto,
    userId: string,
  ): Promise<KanbanColumn> {
    await this.findBoard(projectId, boardId, userId);
    const position = dto.position ?? (await this.nextColumnPosition(boardId));
    return this.columnRepo.save(
      this.columnRepo.create({ boardId, name: dto.name, position }),
    );
  }

  async updateColumn(
    projectId: string,
    boardId: string,
    columnId: string,
    dto: UpdateColumnDto,
    userId: string,
  ): Promise<KanbanColumn> {
    await this.findBoard(projectId, boardId, userId);
    const column = await this.findColumn(boardId, columnId);
    Object.assign(column, dto);
    return this.columnRepo.save(column);
  }

  async removeColumn(
    projectId: string,
    boardId: string,
    columnId: string,
    userId: string,
  ): Promise<void> {
    await this.findBoard(projectId, boardId, userId);
    const column = await this.findColumn(boardId, columnId);
    await this.columnRepo.remove(column);
  }

  async createTask(
    projectId: string,
    boardId: string,
    dto: CreateTaskDto,
    userId: string,
  ): Promise<TaskView> {
    await this.findBoard(projectId, boardId, userId);
    await this.findColumn(boardId, dto.columnId);
    if (dto.parentTaskId) {
      const parent = await this.findTask(boardId, dto.parentTaskId);
      this.assertCanHaveSubtasks(parent);
    }
    await this.assertAssignable(projectId, dto.assigneeUserIds);
    await this.assertTagsAllowed(boardId, dto.tagIds);
    // No id yet, so nothing to self-block or cycle through — only the "same
    // project" half of the check can apply here.
    await this.assertBlockerAllowed(projectId, '', dto.blockedByTaskId);
    const position =
      dto.position ??
      (dto.parentTaskId
        ? await this.nextSubtaskPosition(dto.parentTaskId)
        : await this.nextTaskPosition(dto.columnId));
    const task = await this.taskRepo.save(
      this.taskRepo.create({
        boardId,
        columnId: dto.columnId,
        parentTaskId: dto.parentTaskId ?? null,
        reference: await this.nextReference(projectId),
        branch: dto.branch ?? null,
        title: dto.title,
        description: dto.description ?? null,
        descriptionJson: dto.descriptionJson ?? null,
        technicalNotes: dto.technicalNotes ?? null,
        technicalNotesJson: dto.technicalNotesJson ?? null,
        acceptanceCriteria: dto.acceptanceCriteria ?? null,
        acceptanceCriteriaJson: dto.acceptanceCriteriaJson ?? null,
        dueDate: dto.dueDate ?? null,
        blockedByTaskId: dto.blockedByTaskId ?? null,
        // Whoever is holding the session. Written here and nowhere else —
        // there is no DTO field for it, so no update can reach it afterwards.
        createdByUserId: userId,
        position,
      }),
    );
    if (dto.openQuestions?.length) {
      await this.raiseOpenQuestions(task.id, dto.openQuestions);
    }
    // After the task row, because the join rows need its id.
    if (dto.tagIds?.length) {
      await this.setTags(task.id, dto.tagIds);
    }
    if (dto.assigneeUserIds?.length) {
      await this.setAssignees(task.id, dto.assigneeUserIds);
      await this.announceAssignment(
        projectId,
        boardId,
        task,
        dto.assigneeUserIds,
        userId,
      );
    }
    return (await this.toTaskViews([task]))[0];
  }

  async updateTask(
    projectId: string,
    boardId: string,
    taskId: string,
    dto: UpdateTaskDto,
    userId: string,
  ): Promise<TaskView> {
    await this.findBoard(projectId, boardId, userId);
    const task = await this.findTask(boardId, taskId);
    await this.assertAssignable(projectId, dto.assigneeUserIds);
    await this.assertTagsAllowed(boardId, dto.tagIds);
    await this.assertBlockerAllowed(projectId, taskId, dto.blockedByTaskId);
    // Assignees and tags are rows in other tables, not columns, so they come
    // out before the spread below. Left in, they would be assigned onto the
    // entity as stray properties that TypeORM ignores on save but
    // toTaskView's rest spread would still copy into the response.
    const { assigneeUserIds, tagIds, ...fields } = dto;
    // ValidationPipe hands back a DTO instance carrying every declared field as
    // an own key, so a PATCH of one field would otherwise assign `undefined`
    // over the rest and blank them out in the response.
    Object.assign(
      task,
      Object.fromEntries(
        Object.entries(fields).filter(([, value]) => value !== undefined),
      ),
    );
    // A markdown-only writer (the AI tools, MCP) has replaced a body, so the
    // stored block document is now stale — drop it and let the editor reparse.
    // The editor itself always sends both halves, which is what keeps its own
    // document alive through this.
    for (const field of Object.keys(TASK_BODY_FIELDS) as TaskBodyField[]) {
      const json = TASK_BODY_FIELDS[field];
      if (dto[field] !== undefined && dto[json] === undefined) {
        task[json] = null;
      }
    }
    const saved = await this.taskRepo.save(task);
    // Omitted leaves the tags alone; an empty array clears them — which is why
    // this tests `undefined` rather than truthiness, same as assignees below.
    if (tagIds !== undefined) {
      await this.setTags(taskId, tagIds);
    }
    // Omitted leaves the assignees alone; an empty array clears them. That
    // distinction is why this tests `undefined` rather than truthiness.
    if (assigneeUserIds !== undefined) {
      // Read before the write: `setAssignees` is delete-then-insert, so once it
      // has run there is no record of who was already on the card — and only
      // the people newly added should hear about it.
      const before = await this.assigneeUserIds(taskId);
      await this.setAssignees(taskId, assigneeUserIds);
      await this.announceAssignment(
        projectId,
        boardId,
        saved,
        [...new Set(assigneeUserIds)].filter((id) => !before.includes(id)),
        userId,
      );
    }
    return (await this.toTaskViews([saved]))[0];
  }

  /**
   * Announces a task's new state to everyone on its board.
   *
   * Always the board's shape of a task — counts included — because the board's
   * own cards are repainted from this, not only the open modal. Sending the
   * bare view instead leaves a card showing the counts it last loaded, which
   * is how a ticket could gain three open questions and say nothing about it
   * until the page was reloaded.
   */
  private async publishTaskUpdate(
    boardId: string,
    task: KanbanTask,
  ): Promise<TaskWithSubtaskCount> {
    // Counted against the whole board: `withSubtaskCounts` derives how many
    // children a task has from the list it is given, so a list of one would
    // always say zero.
    const boardTasks = await this.taskRepo.find({ where: { boardId } });
    const counted = await this.withSubtaskCounts(boardTasks);
    const view =
      counted.find((t) => t.id === task.id) ??
      // The task is not on this board any more — deleted, or moved — so there
      // is nothing to count it against. The bare view still names it.
      ({
        ...(await this.toTaskViews([task]))[0],
        subtaskCount: 0,
        commentCount: 0,
        openQuestionCount: 0,
      } satisfies TaskWithSubtaskCount);

    this.realtime.publishToBoard(boardId, {
      type: 'task.updated',
      taskId: task.id,
      task: view,
    });
    return view;
  }

  /**
   * Files the card an AI draft is about to be written into, and marks it as
   * being written.
   *
   * The card exists from this moment: it is on the board, it has a reference,
   * it can be dragged and deleted, and a reload does not lose it. What it does
   * not have yet is anything the agent is going to say. `title` is the note
   * that was typed, which is both something to fall back on if the run never
   * finishes and the thing nobody should have to read on the board while it is
   * still running — the card shows the run instead.
   */
  async createDraftingTask(
    projectId: string,
    boardId: string,
    columnId: string,
    title: string,
    userId: string,
  ): Promise<TaskView> {
    const task = await this.createTask(
      projectId,
      boardId,
      { columnId, title },
      userId,
    );
    await this.taskRepo.update(task.id, { draftStatus: 'drafting' });
    return this.publishTaskUpdate(
      boardId,
      await this.taskRepo.findOneByOrFail({ id: task.id }),
    );
  }

  /**
   * Writes a finished draft onto the card and takes the mark off.
   *
   * Markdown only, with the block documents left null: the editor parses the
   * markdown when the card is opened, and a block document written here would
   * win over the text the agent actually produced. The questions it could not
   * settle are raised as threads in the same breath — a card whose spec landed
   * without its questions is the half-applied state this avoids.
   */
  async applyDraft(
    boardId: string,
    taskId: string,
    draft: {
      title: string;
      description: string;
      technicalNotes: string;
      acceptanceCriteria: string;
      openQuestions?: OpenQuestionDto[];
    },
  ): Promise<void> {
    const task = await this.taskRepo.findOne({ where: { id: taskId } });
    // Deleted while the agent was writing. Nothing to apply, and nothing wrong
    // with that — somebody changed their mind, which they are allowed to do.
    if (!task) return;

    task.title = draft.title.trim() || task.title;
    task.description = draft.description || null;
    task.descriptionJson = null;
    task.technicalNotes = draft.technicalNotes || null;
    task.technicalNotesJson = null;
    task.acceptanceCriteria = draft.acceptanceCriteria || null;
    task.acceptanceCriteriaJson = null;
    task.draftStatus = null;
    task.draftError = null;
    const saved = await this.taskRepo.save(task);

    // Raised before the announcement, not after: the questions are part of
    // what the card now says, and a board told about the new title a moment
    // before the questions exist would count zero of them.
    if (draft.openQuestions?.length) {
      await this.raiseOpenQuestions(taskId, draft.openQuestions);
    }

    await this.publishTaskUpdate(boardId, saved);
  }

  /**
   * Records that a draft run did not finish.
   *
   * The card stays exactly as it was filed — the note is still its title — so
   * the only thing lost is the agent's writing. `draftError` is what the board
   * shows in place of the run, so whoever filed it knows to try again rather
   * than waiting on something that stopped.
   */
  async failDraft(
    boardId: string,
    taskId: string,
    message: string,
  ): Promise<void> {
    const task = await this.taskRepo.findOne({ where: { id: taskId } });
    if (!task) return;
    task.draftStatus = 'failed';
    task.draftError = message;
    await this.publishTaskUpdate(boardId, await this.taskRepo.save(task));
  }

  /**
   * Takes a failed draft's banner off the card, leaving an ordinary task.
   *
   * Dismissing rather than retrying: the note is still the title, so the card
   * is usable as it stands, and whoever filed it can rewrite it by hand or
   * delete it. There is nothing here that needs the agent to be asked again.
   */
  async dismissDraftError(
    projectId: string,
    boardId: string,
    taskId: string,
    userId: string,
  ): Promise<TaskView> {
    await this.findBoard(projectId, boardId, userId);
    const task = await this.findTask(boardId, taskId);
    task.draftStatus = null;
    task.draftError = null;
    return this.publishTaskUpdate(boardId, await this.taskRepo.save(task));
  }

  async moveTask(
    projectId: string,
    boardId: string,
    taskId: string,
    dto: MoveTaskDto,
    userId: string,
  ): Promise<KanbanTask> {
    await this.findBoard(projectId, boardId, userId);
    const task = await this.findTask(boardId, taskId);
    await this.findColumn(boardId, dto.columnId);
    // Captured before the overwrite, because a drag that only reorders sends
    // the column the card is already in — and that is not a status change.
    const fromColumnId = task.columnId;
    task.columnId = dto.columnId;
    task.position = dto.position;
    const saved = await this.taskRepo.save(task);
    if (fromColumnId !== dto.columnId) {
      await this.announceStatusChange(
        projectId,
        boardId,
        saved,
        fromColumnId,
        dto.columnId,
        userId,
      );
    }
    return saved;
  }

  /**
   * Moves a card to a different board in the same project.
   *
   * Its own verb rather than a wider `moveTask`, because almost nothing about
   * a card is board-scoped and the few things that are all have to change
   * together: the card's own `boardId` and `columnId`, every subtask's, the
   * denormalised `boardId` on its notifications and on its embedding chunks,
   * and its tags, which are defined per board and so cannot travel as-is.
   * Getting any one of those wrong leaves a card that renders on neither
   * board, which is why the whole thing is one transaction.
   */
  async transferTask(
    projectId: string,
    boardId: string,
    taskId: string,
    dto: TransferTaskDto,
    userId: string,
  ): Promise<TransferResult> {
    await this.findBoard(projectId, boardId, userId);
    // Doubles as the concurrency check: once a transfer has committed the card
    // is not on the source board any more, so a second one racing it 404s here
    // rather than moving it twice.
    const task = await this.findTask(boardId, taskId);

    if (task.parentTaskId) {
      throw new BadRequestException(
        'Move the parent task — subtasks travel with it.',
      );
    }
    if (dto.toBoardId === boardId) {
      throw new BadRequestException(
        'That task is already on this board. Drag it to reorder it.',
      );
    }

    // Same project only. The reference is minted from the project's own
    // sequence and assignees are validated against project membership, so a
    // cross-project move would have to renumber the card and strip its people.
    await this.findBoardByProject(dto.toBoardId, projectId);
    await this.findColumnByBoard(dto.toColumnId, dto.toBoardId);

    const fromColumnId = task.columnId;
    const position = await this.nextTaskPosition(dto.toColumnId);
    const tagsMatched: string[] = [];
    const tagsDropped: string[] = [];
    let subtasksMoved = 0;

    const saved = await this.dataSource.transaction(async (manager) => {
      // Same reason `patch_task_body` locks: two transfers reading the same row
      // would each compute a valid move and the second would silently win.
      const locked = await manager.findOne(KanbanTask, {
        where: { id: taskId, boardId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) {
        throw new NotFoundException('Task not found');
      }

      locked.boardId = dto.toBoardId;
      locked.columnId = dto.toColumnId;
      locked.position = position;
      const moved = await manager.save(locked);

      const descendants = await manager.find(KanbanTask, {
        where: { parentTaskId: taskId },
      });
      subtasksMoved = descendants.length;
      if (descendants.length > 0) {
        // `columnId` has to be repointed even though a subtask never renders in
        // a column: it is a live foreign key cascading from the *source*
        // board's column, so leaving it would delete the subtask along with a
        // column on a board the card no longer lives on.
        //
        // `position` is deliberately left alone. A subtask's rank orders it
        // inside its parent and never takes part in column ordering —
        // `nextSubtaskPosition` reads by `parentTaskId` while
        // `nextTaskPosition` filters `parentTaskId: IsNull()` — so re-appending
        // one would scramble the parent's subtask list for nothing.
        await manager.update(
          KanbanTask,
          { parentTaskId: taskId },
          { boardId: dto.toBoardId, columnId: dto.toColumnId },
        );
      }

      const allIds = [taskId, ...descendants.map((child) => child.id)];

      // Tags are board-scoped, so none of the card's own survive the move. The
      // destination's identically-named tags are applied in their place and
      // anything it does not define is dropped — nothing is created over there,
      // which would quietly add to another board's vocabulary.
      const wornRows = await manager.find(KanbanTaskTag, {
        where: { taskId: In(allIds) },
      });
      const wornTagIds = [...new Set(wornRows.map((row) => row.tagId))];
      const wornTags =
        wornTagIds.length > 0
          ? await manager.find(KanbanTag, { where: { id: In(wornTagIds) } })
          : [];
      const destinationTags =
        dto.tagMode === 'drop'
          ? []
          : await manager.find(KanbanTag, {
              where: { boardId: dto.toBoardId },
            });
      const destinationByName = new Map(
        destinationTags.map((tag) => [tag.name.trim().toLowerCase(), tag]),
      );
      const replacementByTagId = new Map<string, KanbanTag>();
      for (const tag of wornTags) {
        const match = destinationByName.get(tag.name.trim().toLowerCase());
        if (match) {
          replacementByTagId.set(tag.id, match);
          if (!tagsMatched.includes(tag.name)) tagsMatched.push(tag.name);
        } else if (!tagsDropped.includes(tag.name)) {
          tagsDropped.push(tag.name);
        }
      }

      if (wornRows.length > 0) {
        // Delete-then-insert, like `setTags`: the lists are tiny and a diff
        // buys nothing but a chance to get it wrong.
        await manager.delete(KanbanTaskTag, { taskId: In(allIds) });
        const replacements = wornRows
          .map((row) => ({
            taskId: row.taskId,
            tagId: replacementByTagId.get(row.tagId)?.id,
          }))
          .filter(
            (row): row is { taskId: string; tagId: string } => !!row.tagId,
          );
        const unique = new Map(
          replacements.map((row) => [`${row.taskId}:${row.tagId}`, row]),
        );
        if (unique.size > 0) {
          await manager.insert(KanbanTaskTag, [...unique.values()]);
        }
      }

      // Both of these denormalise `boardId`. An inbox notice left pointing at
      // the old board links to a card the server will not find there, and a
      // board-filtered semantic search would keep turning the card up under
      // the board it has left.
      await manager.update(
        Notification,
        { taskId: In(allIds) },
        { boardId: dto.toBoardId },
      );
      await manager.update(
        TaskEmbeddingChunk,
        { taskId: In(allIds) },
        { boardId: dto.toBoardId },
      );

      return moved;
    });

    // Belt and braces: every tag inserted above came from the destination
    // board's own rows, so this can only fail if something else wrote in
    // between — and a card wearing another board's tag is unremovable from the
    // dialog that would have to remove it.
    const appliedTagIds = await this.taskTagRepo.find({ where: { taskId } });
    await this.assertTagsAllowed(
      dto.toBoardId,
      appliedTagIds.map((row) => row.tagId),
    );

    // Each notice under its own catch: the write has already landed, and a
    // failure to announce it must not read to the caller as a failure to move.
    await this.announceStatusChange(
      projectId,
      dto.toBoardId,
      saved,
      fromColumnId,
      dto.toColumnId,
      userId,
    );
    let view: TaskView;
    try {
      view = await this.publishTaskUpdate(dto.toBoardId, saved);
    } catch (err) {
      this.logger.warn(
        `Could not announce the transfer of task ${taskId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      view = (await this.toTaskViews([saved]))[0];
    }
    try {
      // Without this the source board keeps showing a card that 404s on every
      // interaction, since `findTask` matches on `{ id, boardId }`.
      this.realtime.publishToBoard(boardId, {
        type: 'task.removed',
        taskId,
        toBoardId: dto.toBoardId,
      });
    } catch (err) {
      this.logger.warn(
        `Could not announce the removal of task ${taskId} from board ${boardId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    return { task: view, tagsMatched, tagsDropped, subtasksMoved };
  }

  async removeTask(
    projectId: string,
    boardId: string,
    taskId: string,
    userId: string,
  ): Promise<void> {
    await this.findBoard(projectId, boardId, userId);
    const task = await this.findTask(boardId, taskId);
    await this.taskRepo.remove(task);
  }

  async getTask(
    projectId: string,
    boardId: string,
    taskId: string,
    userId: string,
  ): Promise<TaskWithDetails> {
    await this.findBoard(projectId, boardId, userId);
    const task = await this.findTask(boardId, taskId);
    const comments = await this.commentRepo.find({
      where: { taskId },
      relations: { user: true },
      order: { createdAt: 'ASC' },
    });
    const boardTasks = await this.taskRepo.find({
      where: { boardId },
      order: { position: 'ASC' },
    });
    const subtasks = (await this.withSubtaskCounts(boardTasks)).filter(
      (t) => t.parentTaskId === taskId,
    );
    return {
      task: (await this.toTaskViews([task]))[0],
      subtasks,
      ancestors: this.buildAncestors(boardTasks, task),
      embedding: await this.taskEmbeddings.getState(taskId),
      aiReplyRunning: this.aiRuns.isRunning(taskId),
      aiReplyThreadId: this.aiRuns.runningThread(taskId),
      comments: comments.map((c) => this.toCommentView(c)),
    };
  }

  /**
   * A task's title and description lead-in, with no access check at all.
   *
   * This is what fills the link card Slack or Facebook shows when someone
   * pastes a task URL into a conversation. Those crawlers fetch the page with
   * no session, so the preview cannot sit behind the reader's membership — if
   * it did, every shared ticket would unfurl as a bare URL.
   *
   * The exposure is deliberate and bounded: it takes the task's uuid to ask,
   * which means holding the link already, and the answer is capped at the
   * reference, the title and a short excerpt. Do not widen it — no comments,
   * no technical notes, no assignee, no full description.
   */
  async getTaskPreview(taskId: string): Promise<TaskPreview> {
    const task = await this.taskRepo.findOne({
      where: { id: taskId },
      relations: { board: { project: true } },
    });
    if (!task) throw new NotFoundException('Task not found');
    const excerpt = task.description ? toExcerpt(task.description, 200) : '';
    return {
      reference: task.reference,
      title: task.title,
      // A description that is nothing but a screenshot excerpts to "[image]",
      // which reads worse on a link card than saying nothing does. The
      // placeholders themselves are meaningful in the inbox, so this is
      // dropped here rather than in toExcerpt.
      excerpt: excerpt.replace(/\[(?:image|code)\]/g, '').trim() ? excerpt : '',
      boardName: task.board?.name ?? null,
      projectName: task.board?.project?.name ?? null,
    };
  }

  /**
   * Works out where a new comment sits in the thread, given what it is
   * answering.
   *
   * This is the whole of the one-level rule. The table is a plain adjacency
   * list and the columns allow any depth, so lifting the limit means widening
   * the check below — nothing about the stored shape has to change.
   */
  private async placeInThread(
    taskId: string,
    parentCommentId: string | undefined,
  ): Promise<
    Pick<KanbanTaskComment, 'parentCommentId' | 'rootCommentId' | 'depth'>
  > {
    if (!parentCommentId) {
      // rootCommentId is filled in by the caller once the row has an id.
      return { parentCommentId: null, rootCommentId: null, depth: 0 };
    }

    const parent = await this.commentRepo.findOne({
      where: { id: parentCommentId, taskId },
    });
    if (!parent) {
      throw new NotFoundException(
        'The comment being replied to was not found.',
      );
    }
    if (parent.depth >= MAX_COMMENT_DEPTH) {
      throw new BadRequestException(
        'You can reply to a comment, but not to a reply.',
      );
    }

    return {
      parentCommentId: parent.id,
      // Falls back to the parent's own id for a comment written before this
      // column existed, whose backfilled root is itself anyway.
      rootCommentId: parent.rootCommentId ?? parent.id,
      depth: parent.depth + 1,
    };
  }

  /** The only place a comment row becomes a comment the client can see. */
  private toCommentView(comment: KanbanTaskComment): CommentWithUser {
    return {
      id: comment.id,
      taskId: comment.taskId,
      parentCommentId: comment.parentCommentId,
      rootCommentId: comment.rootCommentId,
      depth: comment.depth,
      userId: comment.userId,
      agentName: comment.agentName,
      content: comment.content,
      contentJson: comment.contentJson,
      kind: comment.kind,
      editedAt: comment.editedAt,
      resolvedAt: comment.resolvedAt,
      resolvedByUserId: comment.resolvedByUserId,
      resolution: comment.resolution,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
      user: comment.user
        ? {
            id: comment.user.id,
            firstName: comment.user.firstName,
            lastName: comment.user.lastName,
            avatarColor: comment.user.avatarColor,
          }
        : null,
    };
  }

  /** Reloads a saved comment with its author attached, ready to hand back. */
  private async loadCommentView(id: string): Promise<CommentWithUser> {
    const fresh = await this.commentRepo.findOne({
      where: { id },
      relations: { user: true },
    });
    if (!fresh) throw new NotFoundException('Comment not found');
    return this.toCommentView(fresh);
  }

  /**
   * Announces a comment to everyone watching the board and files a notice for
   * anyone it mentions by name.
   *
   * Both are deliberately best-effort and awaited after the write: a comment
   * that saved must not fail its request because a listener or the inbox
   * misbehaved. `publishToBoard` already swallows per-listener errors.
   */
  private async announceComment(
    projectId: string,
    boardId: string,
    task: KanbanTask,
    comment: CommentWithUser,
    actorName: string,
  ): Promise<void> {
    this.realtime.publishToBoard(boardId, {
      type: 'comment.created',
      taskId: comment.taskId,
      comment,
    });

    const mentioned = mentionedUserIds(comment.content);
    await this.notifyReplyTarget(
      projectId,
      boardId,
      task,
      comment,
      actorName,
      mentioned,
    );

    if (mentioned.length === 0) return;

    try {
      await this.notifications.notifyMentions(mentioned, comment.userId, {
        projectId,
        boardId,
        taskId: task.id,
        commentId: comment.id,
        actorName,
        taskReference: task.reference,
        taskTitle: task.title,
        excerpt: toExcerpt(comment.content),
      });
    } catch (err) {
      this.logger.warn(
        `Could not file mention notices for comment ${comment.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Tells whoever wrote a comment that it has been answered.
   *
   * Three people never get this notice:
   *
   * - the AI, which has no inbox — a parent with no `userId` came from an
   *   agent, and `@ai` is how you actually reach it;
   * - whoever wrote the reply, since answering yourself is not news (`fanOut`
   *   drops the actor as well, so this is belt and braces);
   * - anyone the reply already names, who is getting the mention notice
   *   instead. Two notices for one reply is worse than the more specific one
   *   alone.
   *
   * Best-effort, like everything else `announceComment` does: the comment has
   * already saved, and an inbox that misbehaves must not fail that write.
   */
  private async notifyReplyTarget(
    projectId: string,
    boardId: string,
    task: KanbanTask,
    comment: CommentWithUser,
    actorName: string,
    mentioned: string[],
  ): Promise<void> {
    if (!comment.parentCommentId) return;

    const parent = await this.commentRepo.findOne({
      where: { id: comment.parentCommentId },
    });
    const author = parent?.userId ?? null;
    if (!author || author === comment.userId) return;
    if (mentioned.includes(author.toLowerCase())) return;

    try {
      await this.notifications.notifyReply([author], comment.userId, {
        projectId,
        boardId,
        taskId: task.id,
        // The reply, not the comment being answered — the inbox link opens the
        // thread by looking at what this reply hangs off.
        commentId: comment.id,
        actorName,
        taskReference: task.reference,
        taskTitle: task.title,
        excerpt: toExcerpt(comment.content),
      });
    } catch (err) {
      this.logger.warn(
        `Could not file a reply notice for comment ${comment.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Files a notice for each person newly put on a card.
   *
   * Best-effort, like `announceComment`, and for the same reason: an inbox that
   * misbehaves must not fail the save that has already happened. The actor is
   * dropped inside `notifyAssigned`, so assigning something to yourself is
   * silent.
   */
  private async announceAssignment(
    projectId: string,
    boardId: string,
    task: KanbanTask,
    addedUserIds: string[],
    actorUserId: string | null,
    agentName: string | null = null,
  ): Promise<void> {
    if (addedUserIds.length === 0) return;

    try {
      await this.notifications.notifyAssigned(addedUserIds, actorUserId, {
        projectId,
        boardId,
        taskId: task.id,
        actorName: await this.actorName(actorUserId, agentName),
        taskReference: task.reference,
        taskTitle: task.title,
        columnName: await this.columnNameFor(task.columnId),
        dueDate: task.dueDate,
      });
    } catch (err) {
      this.logger.warn(
        `Could not file assignment notices for task ${task.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Files a notice for each assignee of a card that has changed column.
   *
   * Takes column ids rather than names so that resolving them happens in here,
   * under the same catch as everything else — a card that has moved must not
   * fail its request because a notice could not be worded.
   */
  private async announceStatusChange(
    projectId: string,
    boardId: string,
    task: KanbanTask,
    fromColumnId: string,
    toColumnId: string,
    actorUserId: string | null,
    agentName: string | null = null,
  ): Promise<void> {
    try {
      const assignees = await this.assigneeUserIds(task.id);
      if (assignees.length === 0) return;

      await this.notifications.notifyStatusChange(assignees, actorUserId, {
        projectId,
        boardId,
        taskId: task.id,
        actorName: await this.actorName(actorUserId, agentName),
        taskReference: task.reference,
        taskTitle: task.title,
        fromColumn: await this.columnNameFor(fromColumnId),
        toColumn: await this.columnNameFor(toColumnId),
      });
    } catch (err) {
      this.logger.warn(
        `Could not file status notices for task ${task.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /** Who is on a task right now, as plain ids. */
  private async assigneeUserIds(taskId: string): Promise<string[]> {
    const rows = await this.taskAssigneeRepo.find({ where: { taskId } });
    return rows.map((row) => row.userId);
  }

  /**
   * A column's name, for a notice that has to read as prose.
   *
   * Falls back instead of throwing. Every caller passes a column id taken from
   * a row that references it, so a miss should be impossible — and if one ever
   * happens, a slightly vague notice beats a failed board write.
   */
  private async columnNameFor(columnId: string): Promise<string> {
    const column = await this.columnRepo.findOne({ where: { id: columnId } });
    return column?.name ?? 'Unknown';
  }

  /** How a comment's author is named in someone else's inbox. */
  private async actorName(userId: string | null, agentName: string | null) {
    if (!userId) return agentName ?? 'The AI';
    const user = await this.userRepo.findOne({ where: { id: userId } });
    return user ? `${user.firstName} ${user.lastName}`.trim() : 'Someone';
  }

  async createComment(
    projectId: string,
    boardId: string,
    taskId: string,
    dto: CreateTaskCommentDto,
    userId: string,
  ): Promise<CommentWithUser> {
    await this.findBoard(projectId, boardId, userId);
    const task = await this.findTask(boardId, taskId);
    const placement = await this.placeInThread(taskId, dto.parentCommentId);
    const comment = await this.commentRepo.save(
      this.commentRepo.create({
        taskId,
        userId,
        content: dto.content,
        contentJson: dto.contentJson ?? null,
        ...placement,
      }),
    );
    // A top-level comment is the root of its own thread, which it cannot know
    // until it has an id.
    if (!comment.rootCommentId) {
      comment.rootCommentId = comment.id;
      await this.commentRepo.save(comment);
    }

    const view = await this.loadCommentView(comment.id);
    await this.announceComment(
      projectId,
      boardId,
      task,
      view,
      await this.actorName(userId, null),
    );
    return view;
  }

  /**
   * Opens one thread per unsettled question on a freshly drafted card.
   *
   * Authored by nobody — `userId` stays null, the same as an AI answer — since
   * the question came from the draft rather than from the person who asked for
   * it. Each is its own root so the argument for one decision never lands in
   * another's thread.
   *
   * No `announceComment`: the card does not exist for anyone else yet, so there
   * is no one to notify and nothing on screen to patch. The questions arrive
   * with the task itself.
   */
  private async raiseOpenQuestions(
    taskId: string,
    questions: OpenQuestionDto[],
  ): Promise<void> {
    for (const question of questions) {
      const comment = await this.commentRepo.save(
        this.commentRepo.create({
          taskId,
          userId: null,
          content: formatOpenQuestion(question),
          contentJson: null,
          kind: 'open_question',
          depth: 0,
        }),
      );
      // A top-level comment is the root of its own thread, which it cannot
      // know until it has an id.
      comment.rootCommentId = comment.id;
      await this.commentRepo.save(comment);
    }
  }

  /**
   * The whole of a question's thread: the question, then its replies oldest
   * first. What the resolver reads to work out what was agreed.
   */
  async loadQuestionThread(
    taskId: string,
    commentId: string,
  ): Promise<{ question: KanbanTaskComment; replies: CommentWithUser[] }> {
    const question = await this.commentRepo.findOne({
      where: { id: commentId, taskId },
    });
    if (!question) throw new NotFoundException('Comment not found');
    if (question.kind !== 'open_question') {
      throw new BadRequestException(
        'Only an open question can be resolved; this is an ordinary comment.',
      );
    }

    const thread = await this.commentRepo.find({
      where: { rootCommentId: commentId },
      relations: { user: true },
      order: { createdAt: 'ASC' },
    });

    return {
      question,
      replies: thread
        .filter((c) => c.id !== commentId)
        .map((c) => this.toCommentView(c)),
    };
  }

  /**
   * Writes a settled question's outcome into the card and closes the thread.
   *
   * One transaction with the task row locked, for the same reason
   * `patch_task_body` takes one: two resolutions landing at once would
   * otherwise each patch the text the other had already replaced, and the
   * second save would quietly discard the first. Marking the comment resolved
   * rides along, so a card can never show a resolved question whose decision
   * never made it into the body.
   */
  async applyQuestionResolution(
    projectId: string,
    boardId: string,
    taskId: string,
    commentId: string,
    outcome: {
      resolution: string;
      descriptionEdits: BodyEdit[];
      acceptanceCriteriaEdits: BodyEdit[];
    },
    userId: string,
  ): Promise<{ task: TaskView; comment: CommentWithUser }> {
    await this.findBoard(projectId, boardId, userId);

    const edited = await this.dataSource.transaction(async (manager) => {
      const task = await manager.findOne(KanbanTask, {
        where: { id: taskId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!task) throw new NotFoundException('Task not found');

      const fields: [TaskBodyField, BodyEdit[]][] = [
        ['description', outcome.descriptionEdits],
        ['acceptanceCriteria', outcome.acceptanceCriteriaEdits],
      ];

      for (const [field, edits] of fields) {
        if (!edits.length) continue;
        const current = task[field] ?? '';
        if (!current.trim()) {
          throw new BadRequestException(
            `The resolution edits ${field}, which is empty on this task.`,
          );
        }
        try {
          task[field] = applyBodyEdits(current, edits).text;
        } catch (err) {
          if (err instanceof BodyPatchError) {
            throw new BadRequestException(
              `The resolution could not be written into ${field}: ${err.message}`,
            );
          }
          throw err;
        }
        // Same as everywhere else a markdown-only writer touches a body: the
        // stored block document is what the editor renders, and it is stale
        // the moment the text behind it moves.
        task[TASK_BODY_FIELDS[field]] = null;
      }

      const saved = await manager.save(task);

      const comment = await manager.findOne(KanbanTaskComment, {
        where: { id: commentId, taskId },
      });
      if (!comment) throw new NotFoundException('Comment not found');
      comment.resolvedAt = new Date();
      comment.resolvedByUserId = userId;
      comment.resolution = outcome.resolution;
      await manager.save(comment);

      return saved;
    });

    // Counted, not bare: settling a question is exactly the write that should
    // take one off the card's marker, and a payload without the count would
    // leave the board claiming the question is still open.
    const task = await this.publishTaskUpdate(boardId, edited);
    const comment = await this.loadCommentView(commentId);

    // Everyone with the card open is looking at both the body and the thread,
    // and only one of the two arriving is worse than neither.
    this.realtime.publishToBoard(boardId, {
      type: 'comment.updated',
      taskId,
      comment,
    });

    return { task, comment };
  }

  async listComments(
    projectId: string,
    boardId: string,
    taskId: string,
    userId: string,
  ): Promise<CommentWithUser[]> {
    await this.findBoard(projectId, boardId, userId);
    await this.findTask(boardId, taskId);
    const comments = await this.commentRepo.find({
      where: { taskId },
      relations: { user: true },
      order: { createdAt: 'ASC' },
    });
    return comments.map((c) => this.toCommentView(c));
  }

  /**
   * Edits a comment in place. Only its author, and only a comment a person
   * wrote: an AI or agent comment is append-only, so what the thread shows is
   * always what the agent actually said. Removing one is still allowed.
   */
  async updateComment(
    projectId: string,
    boardId: string,
    taskId: string,
    commentId: string,
    dto: UpdateTaskCommentDto,
    userId: string,
  ): Promise<CommentWithUser> {
    await this.findBoard(projectId, boardId, userId);
    const task = await this.findTask(boardId, taskId);
    const comment = await this.commentRepo.findOne({
      where: { id: commentId, taskId },
    });
    if (!comment) throw new NotFoundException('Comment not found');

    if (comment.userId === null) {
      throw new ForbiddenException(
        'Comments left by the AI or a coding agent cannot be edited.',
      );
    }
    if (comment.userId !== userId) {
      throw new ForbiddenException('You can only edit your own comments.');
    }

    comment.content = dto.content;
    comment.contentJson = dto.contentJson ?? null;
    comment.editedAt = new Date();
    await this.commentRepo.save(comment);

    const view = await this.loadCommentView(comment.id);
    this.realtime.publishToBoard(boardId, {
      type: 'comment.updated',
      taskId,
      comment: view,
    });

    // An edit can add a mention that was not there when the comment was
    // posted, and the person named in it has still not been told.
    const mentioned = mentionedUserIds(view.content);
    if (mentioned.length > 0) {
      try {
        await this.notifications.notifyMentions(mentioned, userId, {
          projectId,
          boardId,
          taskId,
          commentId: view.id,
          actorName: await this.actorName(userId, null),
          taskReference: task.reference,
          taskTitle: task.title,
          excerpt: toExcerpt(view.content),
        });
      } catch (err) {
        this.logger.warn(
          `Could not file mention notices for edited comment ${view.id}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return view;
  }

  /**
   * Removes a comment. Its author can always remove their own. A comment with
   * no author came from the AI or a coding agent, and a project owner can
   * remove one of those — otherwise a wrong or half-finished answer would sit
   * in the thread with nobody able to take it down.
   */
  async deleteComment(
    projectId: string,
    boardId: string,
    taskId: string,
    commentId: string,
    userId: string,
  ): Promise<void> {
    await this.findBoard(projectId, boardId, userId);
    await this.findTask(boardId, taskId);
    const comment = await this.commentRepo.findOne({
      where: { id: commentId, taskId },
    });
    if (!comment) throw new NotFoundException('Comment not found');

    if (comment.userId === null) {
      const role = await this.projectsService.getRole(projectId, userId);
      if (role !== 'owner') {
        throw new ForbiddenException(
          'Only a project owner can delete a comment left by the AI or a coding agent.',
        );
      }
    } else if (comment.userId !== userId) {
      throw new ForbiddenException('You can only delete your own comments.');
    }

    await this.commentRepo.remove(comment);
    // The notice stays — "you were mentioned" is still true — but it stops
    // pointing at a comment that is no longer in the thread.
    await this.notifications.detachComment(commentId);

    this.realtime.publishToBoard(boardId, {
      type: 'comment.deleted',
      taskId,
      commentId,
    });
  }

  private async findBoard(
    projectId: string,
    boardId: string,
    userId: string,
  ): Promise<KanbanBoard> {
    await this.projectsService.findOne(projectId, userId);
    const board = await this.boardRepo.findOne({
      where: { id: boardId, projectId },
    });
    if (!board) {
      throw new NotFoundException('Board not found');
    }
    return board;
  }

  private async findColumn(
    boardId: string,
    columnId: string,
  ): Promise<KanbanColumn> {
    const column = await this.columnRepo.findOne({
      where: { id: columnId, boardId },
    });
    if (!column) {
      throw new NotFoundException('Column not found');
    }
    return column;
  }

  private async findTask(boardId: string, taskId: string): Promise<KanbanTask> {
    const task = await this.taskRepo.findOne({
      where: { id: taskId, boardId },
    });
    if (!task) {
      throw new NotFoundException('Task not found');
    }
    return task;
  }

  private async nextColumnPosition(boardId: string): Promise<number> {
    const last = await this.columnRepo.findOne({
      where: { boardId },
      order: { position: 'DESC' },
    });
    return (last?.position ?? 0) + POSITION_STEP;
  }

  private async nextTaskPosition(columnId: string): Promise<number> {
    const last = await this.taskRepo.findOne({
      where: { columnId, parentTaskId: IsNull() },
      order: { position: 'DESC' },
    });
    return (last?.position ?? 0) + POSITION_STEP;
  }

  private async nextSubtaskPosition(parentTaskId: string): Promise<number> {
    const last = await this.taskRepo.findOne({
      where: { parentTaskId },
      order: { position: 'DESC' },
    });
    return (last?.position ?? 0) + POSITION_STEP;
  }

  /**
   * Walks up the parent chain, root-first, so the UI can render a breadcrumb.
   * Guards against cycles so a corrupt chain can't hang the request.
   */
  private buildAncestors(
    boardTasks: KanbanTask[],
    task: KanbanTask,
  ): TaskAncestor[] {
    const byId = new Map(boardTasks.map((t) => [t.id, t]));
    const ancestors: TaskAncestor[] = [];
    const seen = new Set<string>([task.id]);
    let current = task.parentTaskId ? byId.get(task.parentTaskId) : undefined;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      ancestors.unshift({ id: current.id, title: current.title });
      current = current.parentTaskId
        ? byId.get(current.parentTaskId)
        : undefined;
    }
    return ancestors;
  }

  private async findBoardByProject(
    boardId: string,
    projectId: string,
  ): Promise<KanbanBoard> {
    const board = await this.boardRepo.findOne({
      where: { id: boardId, projectId },
    });
    if (!board) throw new NotFoundException('Board not found');
    return board;
  }

  private async findColumnByBoard(
    columnId: string,
    boardId: string,
  ): Promise<KanbanColumn> {
    const column = await this.columnRepo.findOne({
      where: { id: columnId, boardId },
    });
    if (!column) throw new NotFoundException('Column not found');
    return column;
  }

  private async findTaskByBoard(
    taskId: string,
    boardId: string,
  ): Promise<KanbanTask> {
    const task = await this.taskRepo.findOne({
      where: { id: taskId, boardId },
    });
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  /**
   * Tools may address a task either way: by `taskId` (with its `boardId`) or by
   * the reference a human quoted, which needs no board at all. Both are checked
   * against the calling project, so neither can reach another project's task.
   */
  private async resolveTaskParam(
    projectId: string,
    params: Record<string, unknown>,
  ): Promise<KanbanTask> {
    const reference = params.reference as string | undefined;
    if (reference) {
      return this.findTaskByReference(projectId, reference);
    }
    const taskId = params.taskId as string | undefined;
    const boardId = params.boardId as string | undefined;
    if (!taskId || !boardId) {
      throw new BadRequestException(
        'Identify the task with either `reference` (APRAS-001) or both `taskId` and `boardId`.',
      );
    }
    await this.findBoardByProject(boardId, projectId);
    return this.findTaskByBoard(taskId, boardId);
  }

  /**
   * Turns a tool's `blockedByReference` into a task id. Undefined means the
   * caller said nothing about the dependency; an empty string is how it is
   * cleared, matching how `branch` behaves on this path.
   */
  private async resolveBlockerParam(
    projectId: string,
    params: Record<string, unknown>,
  ): Promise<string | null | undefined> {
    const reference = params.blockedByReference;
    if (reference === undefined) return undefined;
    if (typeof reference !== 'string' || !reference.trim()) return null;
    return (await this.findTaskByReference(projectId, reference)).id;
  }

  async executeToolAction(
    projectId: string,
    action: string,
    params: Record<string, unknown>,
    userId?: string,
    agentName?: string | null,
  ): Promise<string> {
    const sanitize = (v: unknown) => (v === '' ? undefined : v);

    switch (action) {
      case 'list_boards': {
        const boards = await this.boardRepo.find({
          where: { projectId },
          order: { createdAt: 'ASC' },
        });
        return JSON.stringify(boards);
      }

      case 'get_board': {
        const boardId = params.boardId as string;
        const board = await this.findBoardByProject(boardId, projectId);
        const columns = await this.columnRepo.find({
          where: { boardId },
          order: { position: 'ASC' },
        });
        const tasks = await this.taskRepo.find({
          where: { boardId },
          order: { position: 'ASC' },
        });
        const withCounts = await this.withSubtaskCounts(tasks);
        return JSON.stringify({
          ...board,
          columns: columns.map((col) => ({
            ...col,
            tasks: withCounts.filter(
              (t) => t.columnId === col.id && !t.parentTaskId,
            ),
          })),
        });
      }

      case 'create_board': {
        const board = await this.boardRepo.save(
          this.boardRepo.create({
            projectId,
            name: params.name as string,
            description: (params.description as string) ?? null,
          }),
        );
        const defaultColumns = DEFAULT_COLUMNS.map((name, index) =>
          this.columnRepo.create({
            boardId: board.id,
            name,
            position: (index + 1) * POSITION_STEP,
          }),
        );
        await this.columnRepo.save(defaultColumns);
        return JSON.stringify(board);
      }

      case 'update_board': {
        const boardId = params.boardId as string;
        const board = await this.findBoardByProject(boardId, projectId);
        if (params.name !== undefined) board.name = params.name as string;
        if (params.description !== undefined)
          board.description = (params.description as string) ?? null;
        const updated = await this.boardRepo.save(board);
        return JSON.stringify(updated);
      }

      case 'delete_board': {
        const boardId = params.boardId as string;
        const board = await this.findBoardByProject(boardId, projectId);
        await this.boardRepo.remove(board);
        return JSON.stringify({ deleted: true });
      }

      case 'create_column': {
        const boardId = params.boardId as string;
        await this.findBoardByProject(boardId, projectId);
        const position =
          (sanitize(params.position) as number) ??
          (await this.nextColumnPosition(boardId));
        const column = await this.columnRepo.save(
          this.columnRepo.create({
            boardId,
            name: params.name as string,
            position,
          }),
        );
        return JSON.stringify(column);
      }

      case 'update_column': {
        const boardId = params.boardId as string;
        const columnId = params.columnId as string;
        await this.findBoardByProject(boardId, projectId);
        const column = await this.findColumnByBoard(columnId, boardId);
        if (params.name !== undefined) column.name = params.name as string;
        const updated = await this.columnRepo.save(column);
        return JSON.stringify(updated);
      }

      case 'delete_column': {
        const boardId = params.boardId as string;
        const columnId = params.columnId as string;
        await this.findBoardByProject(boardId, projectId);
        const column = await this.findColumnByBoard(columnId, boardId);
        await this.columnRepo.remove(column);
        return JSON.stringify({ deleted: true });
      }

      case 'create_task': {
        const boardId = params.boardId as string;
        const columnId = params.columnId as string;
        await this.findBoardByProject(boardId, projectId);
        await this.findColumnByBoard(columnId, boardId);
        const parentTaskId = sanitize(params.parentTaskId) as
          string | undefined;
        if (parentTaskId) {
          const parent = await this.findTaskByBoard(parentTaskId, boardId);
          this.assertCanHaveSubtasks(parent);
        }
        const blockedByTaskId =
          (await this.resolveBlockerParam(projectId, params)) ?? null;
        await this.assertBlockerAllowed(projectId, '', blockedByTaskId);
        const position =
          (sanitize(params.position) as number) ??
          (parentTaskId
            ? await this.nextSubtaskPosition(parentTaskId)
            : await this.nextTaskPosition(columnId));
        const task = await this.taskRepo.save(
          this.taskRepo.create({
            boardId,
            columnId,
            parentTaskId: parentTaskId ?? null,
            reference: await this.nextReference(projectId),
            branch: (sanitize(params.branch) as string) ?? null,
            blockedByTaskId,
            title: params.title as string,
            description: (params.description as string) ?? null,
            technicalNotes: (params.technicalNotes as string) ?? null,
            acceptanceCriteria: (params.acceptanceCriteria as string) ?? null,
            // Both halves of the attribution: the token's owner, and the agent
            // that spent it. The in-app chat passes neither — it has no user in
            // its tool context — so a card filed there reads as unknown.
            createdByUserId: userId ?? null,
            createdByAgentName: agentName ?? null,
            position,
          }),
        );
        return JSON.stringify(task);
      }

      case 'update_task': {
        const task = await this.resolveTaskParam(projectId, params);
        if (params.title !== undefined) task.title = params.title as string;
        // An explicit empty string is how a caller clears the branch.
        if (params.branch !== undefined) {
          task.branch = (params.branch as string) || null;
        }
        const blocker = await this.resolveBlockerParam(projectId, params);
        if (blocker !== undefined) {
          await this.assertBlockerAllowed(projectId, task.id, blocker);
          task.blockedByTaskId = blocker;
        }
        // Markdown-only writers: the stored block document is stale the moment
        // the text behind it changes, and it is what the editor renders.
        for (const field of Object.keys(TASK_BODY_FIELDS) as TaskBodyField[]) {
          if (params[field] === undefined) continue;
          task[field] = (params[field] as string) ?? null;
          task[TASK_BODY_FIELDS[field]] = null;
        }
        const updated = await this.taskRepo.save(task);
        return JSON.stringify(updated);
      }

      case 'patch_task_body': {
        const field = params.field as TaskBodyField;
        if (!Object.prototype.hasOwnProperty.call(TASK_BODY_FIELDS, field)) {
          throw new BadRequestException(
            `field must be one of ${Object.keys(TASK_BODY_FIELDS)
              .map((name) => `"${name}"`)
              .join(', ')}; got ${JSON.stringify(params.field)}.`,
          );
        }
        if (!Array.isArray(params.edits)) {
          throw new BadRequestException(
            '`edits` must be a list of {find, replace} pairs, each quoting text exactly as it appears in the current body.',
          );
        }
        // Resolves identity (reference, or taskId+boardId) against the
        // project. The row this finds is re-fetched and locked below —
        // nothing from this copy is read for the patch itself.
        const identified = await this.resolveTaskParam(projectId, params);

        // Without a lock, two overlapping calls can both read the same
        // pre-edit text, both compute a valid patch against it, and the
        // second save silently discards the first — each call's `find`
        // matched once against what it saw, so nothing here would notice.
        // `pessimistic_write` (SELECT ... FOR UPDATE) makes the second call
        // wait for the first to commit and then read *its* result, so the
        // second patch lands on top of the first instead of erasing it.
        return this.dataSource.transaction(async (manager) => {
          const task = await manager.findOne(KanbanTask, {
            where: { id: identified.id },
            lock: { mode: 'pessimistic_write' },
          });
          if (!task) {
            throw new NotFoundException('Task not found');
          }
          const current = task[field] ?? '';
          if (!current.trim()) {
            throw new BadRequestException(
              `${field} is empty on ${task.reference ?? task.id}, so there is nothing to patch. Use update_task to write the field for the first time.`,
            );
          }
          let result: BodyPatchResult;
          try {
            result = applyBodyEdits(current, params.edits as BodyEdit[]);
          } catch (err) {
            if (err instanceof BodyPatchError) {
              throw new BadRequestException(err.message);
            }
            throw err;
          }
          // Same reason as update_task above: the stored block document is
          // what the editor renders, and it is stale the moment the text
          // moves.
          task[field] = result.text;
          task[TASK_BODY_FIELDS[field]] = null;
          const patched = await manager.save(task);
          // Deliberately not the whole row: returning the full body invites
          // the caller to hold it in context and send it back, which is the
          // habit this action exists to break. The changed regions are what
          // a caller needs to confirm the edit landed.
          return JSON.stringify({
            patched: true,
            reference: patched.reference,
            taskId: patched.id,
            boardId: patched.boardId,
            field,
            editsApplied: result.edits.length,
            before: result.before,
            after: result.after,
            edits: result.edits,
            updatedAt: patched.updatedAt,
          });
        });
      }

      case 'move_task': {
        const columnId = params.columnId as string;
        const task = await this.resolveTaskParam(projectId, params);
        await this.findColumnByBoard(columnId, task.boardId);
        const fromColumnId = task.columnId;
        task.columnId = columnId;
        // Dropping it at the bottom is the sane default for a caller that only
        // said which column it belongs in.
        task.position =
          (sanitize(params.position) as number) ??
          (await this.nextTaskPosition(columnId));
        const updated = await this.taskRepo.save(task);
        // The assignees hear about this one too, and the notice names whichever
        // agent moved it rather than a person.
        if (fromColumnId !== columnId) {
          await this.announceStatusChange(
            projectId,
            task.boardId,
            updated,
            fromColumnId,
            columnId,
            userId ?? null,
            agentName ?? null,
          );
        }
        return JSON.stringify(updated);
      }

      case 'delete_task': {
        const boardId = params.boardId as string;
        const taskId = params.taskId as string;
        await this.findBoardByProject(boardId, projectId);
        const task = await this.findTaskByBoard(taskId, boardId);
        await this.taskRepo.remove(task);
        return JSON.stringify({ deleted: true });
      }

      case 'get_task': {
        const task = await this.resolveTaskParam(projectId, params);
        const { boardId, id: taskId } = task;
        const comments = await this.commentRepo.find({
          where: { taskId },
          relations: { user: true },
          order: { createdAt: 'ASC' },
        });
        const boardTasks = await this.taskRepo.find({
          where: { boardId },
          order: { position: 'ASC' },
        });
        // A caller who looked the task up by reference knows nothing about
        // where it lives, and needs the columns to be able to move it.
        const board = await this.boardRepo.findOne({ where: { id: boardId } });
        const columns = await this.columnRepo.find({
          where: { boardId },
          order: { position: 'ASC' },
        });
        return JSON.stringify({
          // The view rather than the row: a bare `blockedByTaskId` uuid tells
          // the caller nothing about what it is waiting on.
          task: (await this.toTaskViews([task]))[0],
          board: board ? { id: board.id, name: board.name } : null,
          columns: columns.map((c) => ({ id: c.id, name: c.name })),
          column: columns.find((c) => c.id === task.columnId)?.name ?? null,
          // Trimmed to id/reference/title: an agent that needs more calls
          // get_task on the subtask itself rather than paying for every body
          // up front. reference is included so a subsequent get_task can use
          // it directly, without boardId.
          subtasks: boardTasks
            .filter((t) => t.parentTaskId === taskId)
            .map((t) => ({ id: t.id, reference: t.reference, title: t.title })),
          ancestors: this.buildAncestors(boardTasks, task),
          comments: comments.map((c) => ({
            id: c.id,
            taskId: c.taskId,
            userId: c.userId,
            agentName: c.agentName,
            content: c.content,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
            user: c.user
              ? {
                  id: c.user.id,
                  firstName: c.user.firstName,
                  lastName: c.user.lastName,
                }
              : null,
          })),
        });
      }

      case 'create_comment': {
        const task = await this.resolveTaskParam(projectId, params);
        const comment = await this.commentRepo.save(
          this.commentRepo.create({
            taskId: task.id,
            userId: userId ?? null,
            // Every comment on this path came in over MCP, so the token name is
            // the agent that wrote it.
            agentName: agentName ?? null,
            content: params.content as string,
          }),
        );
        // An agent writing into a thread someone has open is exactly the case
        // the live thread exists for, so this path announces itself the same
        // way the web composer does.
        const view = await this.loadCommentView(comment.id);
        await this.announceComment(
          projectId,
          task.boardId,
          task,
          view,
          await this.actorName(comment.userId, comment.agentName),
        );
        return JSON.stringify(comment);
      }

      default:
        return JSON.stringify({
          error: `Unknown action: ${action}. Available: list_boards, get_board, create_board, update_board, delete_board, create_column, update_column, delete_column, create_task, update_task, patch_task_body, move_task, delete_task, get_task, create_comment`,
        });
    }
  }
}
