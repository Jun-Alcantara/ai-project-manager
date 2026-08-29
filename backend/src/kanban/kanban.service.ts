import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { Project } from '../entities/project.entity';
import { User } from '../entities/user.entity';
import { KanbanBoard } from '../entities/kanban-board.entity';
import { KanbanColumn } from '../entities/kanban-column.entity';
import { KanbanTask } from '../entities/kanban-task.entity';
import {
  KanbanEpic,
  EPIC_COLORS,
  isEpicColor,
  type EpicColor,
} from '../entities/kanban-epic.entity';
import {
  KanbanTaskComment,
  type KanbanTaskCommentKind,
} from '../entities/kanban-task-comment.entity';
import { ProjectsService } from '../projects/projects.service';
import {
  TaskEmbeddingService,
  type TaskEmbeddingStateView,
} from '../embeddings/task-embedding.service';
import {
  CreateBoardDto,
  UpdateBoardDto,
  CreateColumnDto,
  UpdateColumnDto,
  CreateTaskDto,
  UpdateTaskDto,
  MoveTaskDto,
  CreateTaskCommentDto,
  UpdateTaskCommentDto,
  CreateEpicDto,
  UpdateEpicDto,
} from './dto/kanban.dto';
import { RealtimeService } from '../events/realtime.service';
import { AiRunsService } from '../events/ai-runs.service';
import { NotificationsService } from '../notifications/notifications.service';
import { mentionedUserIds, toExcerpt } from './mentions';

const POSITION_STEP = 1024;
const DEFAULT_COLUMNS = ['To Do', 'In Progress', 'Done'];

/** Enough initials to stay recognisable without turning into a sentence. */
const MAX_PREFIX_LENGTH = 5;
/** Used when a project name has no letters or digits to take initials from. */
const FALLBACK_PREFIX = 'TASK';

/** The assignee fields safe to expose — never the raw User row. */
export interface TaskAssignee {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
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

/** The epic a task belongs to, summarised — enough to draw its chip. */
export interface TaskEpicRef {
  id: string;
  name: string;
  color: EpicColor;
}

export type TaskView = Omit<KanbanTask, 'assignee' | 'blockedBy' | 'epic'> & {
  assignee: TaskAssignee | null;
  blockedBy: TaskBlocker | null;
  epic: TaskEpicRef | null;
};

/**
 * An epic as the client reads it. `taskCount` spans every board in the project
 * and includes subtasks: if someone deliberately filed a subtask into an epic,
 * it is in the epic. There is no progress figure — "done" does not exist in
 * this schema, only whichever column a card happens to sit in, and every board
 * names its own.
 */
export interface EpicView extends KanbanEpic {
  taskCount: number;
}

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
};

export interface BoardWithContent extends KanbanBoard {
  columns: (KanbanColumn & { tasks: TaskWithSubtaskCount[] })[];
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
}

export interface CommentWithUser {
  id: string;
  taskId: string;
  userId: string | null;
  /** Set when the comment came from an agent: the name of its MCP token. */
  agentName: string | null;
  content: string;
  /** The block tree behind the markdown, when one was stored. */
  contentJson: unknown[] | null;
  /** `error` marks a note the AI left about why it could not answer. */
  kind: KanbanTaskCommentKind;
  /** When the author last edited the body, or null if they never did. */
  editedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  user: { id: string; firstName: string; lastName: string } | null;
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
    @InjectRepository(KanbanEpic)
    private readonly epicRepo: Repository<KanbanEpic>,
    @InjectRepository(KanbanTaskComment)
    private readonly commentRepo: Repository<KanbanTaskComment>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly realtime: RealtimeService,
    private readonly aiRuns: AiRunsService,
    private readonly notifications: NotificationsService,
    private readonly projectsService: ProjectsService,
    private readonly taskEmbeddings: TaskEmbeddingService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.backfillReferences();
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
   * Finds an epic by name anywhere in the project. An epic has no reference —
   * its name is its handle — so this is how an agent asking to file something
   * "under Billing" is answered. Case-insensitive, like the reference lookup
   * above.
   */
  private async findEpicByName(
    projectId: string,
    name: string,
  ): Promise<KanbanEpic> {
    const matches = await this.epicRepo
      .createQueryBuilder('epic')
      .where('epic.projectId = :projectId', { projectId })
      .andWhere('UPPER(epic.name) = :name', {
        name: name.trim().toUpperCase(),
      })
      .getMany();
    if (matches.length === 0) {
      const known = await this.epicRepo.find({
        where: { projectId },
        order: { createdAt: 'ASC' },
      });
      throw new NotFoundException(
        known.length === 0
          ? `No epic named "${name}" — this project has no epics yet. Create one with create_epic.`
          : `No epic named "${name}" in this project. Existing epics: ${known
              .map((epic) => epic.name)
              .join(', ')}`,
      );
    }
    // The name check on write is case-insensitive, so this should be
    // unreachable — but two writers racing can still land two, and picking one
    // silently would file the work somewhere nobody asked for.
    if (matches.length > 1) {
      throw new BadRequestException(
        `More than one epic named "${name}" in this project — rename one of them first`,
      );
    }
    return matches[0];
  }

  /** Resolves the assignee of each task in one query, keyed by user id. */
  private async loadAssignees(
    tasks: KanbanTask[],
  ): Promise<Map<string, TaskAssignee>> {
    const ids = [
      ...new Set(
        tasks
          .map((task) => task.assigneeUserId)
          .filter((id): id is string => !!id),
      ),
    ];
    if (ids.length === 0) return new Map();

    const users = await this.userRepo.find({ where: { id: In(ids) } });
    return new Map(
      users.map((user) => [
        user.id,
        {
          id: user.id,
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
        },
      ]),
    );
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

  /** Resolves the epic of each task in one query, keyed by epic id. */
  private async loadEpics(
    tasks: KanbanTask[],
  ): Promise<Map<string, TaskEpicRef>> {
    const ids = [
      ...new Set(
        tasks.map((task) => task.epicId).filter((id): id is string => !!id),
      ),
    ];
    if (ids.length === 0) return new Map();

    const epics = await this.epicRepo.find({ where: { id: In(ids) } });
    return new Map(
      epics.map((epic) => [
        epic.id,
        { id: epic.id, name: epic.name, color: epic.color },
      ]),
    );
  }

  private toTaskView(
    task: KanbanTask,
    assignees: Map<string, TaskAssignee>,
    blockers: Map<string, TaskBlocker>,
    epics: Map<string, TaskEpicRef>,
  ): TaskView {
    // Drop the relation properties so neither a full User row, a whole blocking
    // task, nor an entire epic can ride along in the response.
    const {
      assignee: _assignee,
      blockedBy: _blockedBy,
      epic: _epic,
      ...rest
    } = task;
    return {
      ...rest,
      assignee: task.assigneeUserId
        ? (assignees.get(task.assigneeUserId) ?? null)
        : null,
      blockedBy: task.blockedByTaskId
        ? (blockers.get(task.blockedByTaskId) ?? null)
        : null,
      epic: task.epicId ? (epics.get(task.epicId) ?? null) : null,
    };
  }

  private async toTaskViews(tasks: KanbanTask[]): Promise<TaskView[]> {
    const [assignees, blockers, epics] = await Promise.all([
      this.loadAssignees(tasks),
      this.loadBlockers(tasks),
      this.loadEpics(tasks),
    ]);
    return tasks.map((task) =>
      this.toTaskView(task, assignees, blockers, epics),
    );
  }

  /**
   * Assignment is restricted to project members: anyone else could not open
   * the task they were assigned to.
   */
  private async assertAssignable(
    projectId: string,
    assigneeUserId: string | null | undefined,
  ): Promise<void> {
    if (!assigneeUserId) return;
    const role = await this.projectsService.getRole(projectId, assigneeUserId);
    if (!role) {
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
   * An epic gathers work across boards, so the check is against the project —
   * but never outside it, or a task would sit in an epic its own viewers cannot
   * see. There is deliberately no cycle walk of the kind the blocker check
   * above does: an epic is not a task, so there is no chain to loop.
   */
  private async assertEpicAllowed(
    projectId: string,
    epicId: string | null | undefined,
  ): Promise<void> {
    if (!epicId) return;
    const epic = await this.epicRepo.findOne({
      where: { id: epicId, projectId },
    });
    if (!epic) {
      throw new BadRequestException(
        'A task can only belong to an epic in the same project',
      );
    }
  }

  /**
   * An epic's name is its handle — it has no reference, and "file this under
   * Billing" is how an agent addresses one — so a project cannot hold two that
   * differ only in case. Enforced here rather than by a unique index because
   * the index would have to be on lower(name), which TypeORM's synchronize
   * cannot reproduce: a developer's database would then quietly enforce a
   * different rule from production's.
   */
  private async assertEpicNameFree(
    projectId: string,
    name: string,
    exceptEpicId?: string,
  ): Promise<void> {
    const query = this.epicRepo
      .createQueryBuilder('epic')
      .where('epic.projectId = :projectId', { projectId })
      .andWhere('UPPER(epic.name) = :name', {
        name: name.trim().toUpperCase(),
      });
    if (exceptEpicId) {
      query.andWhere('epic.id != :exceptEpicId', { exceptEpicId });
    }
    const existing = await query.getOne();
    if (existing) {
      throw new BadRequestException(
        `An epic named "${existing.name}" already exists in this project`,
      );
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

  /**
   * Every epic in the project, oldest first — the order boards are listed in.
   * The counts come back as one grouped query rather than one per epic, for the
   * reason `countCommentsByTask` gives.
   */
  async listEpics(projectId: string, userId: string): Promise<EpicView[]> {
    await this.projectsService.findOne(projectId, userId);
    const epics = await this.epicRepo.find({
      where: { projectId },
      order: { createdAt: 'ASC' },
    });
    const counts = await this.countTasksByEpic(projectId);
    return epics.map((epic) => ({
      ...epic,
      taskCount: counts.get(epic.id) ?? 0,
    }));
  }

  private async countTasksByEpic(
    projectId: string,
  ): Promise<Map<string, number>> {
    const rows = await this.taskRepo
      .createQueryBuilder('task')
      .innerJoin(KanbanBoard, 'board', 'board.id = task.boardId')
      .select('task.epicId', 'epicId')
      .addSelect('COUNT(*)', 'count')
      .where('board.projectId = :projectId', { projectId })
      .andWhere('task.epicId IS NOT NULL')
      .groupBy('task.epicId')
      .getRawMany<{ epicId: string; count: string }>();
    return new Map(rows.map((row) => [row.epicId, Number(row.count)]));
  }

  async createEpic(
    projectId: string,
    dto: CreateEpicDto,
    userId: string,
  ): Promise<EpicView> {
    await this.projectsService.findOne(projectId, userId);
    await this.assertEpicNameFree(projectId, dto.name);
    const epic = await this.epicRepo.save(
      this.epicRepo.create({
        projectId,
        name: dto.name.trim(),
        color: dto.color ?? 'slate',
        description: dto.description?.trim() || null,
      }),
    );
    return { ...epic, taskCount: 0 };
  }

  async updateEpic(
    projectId: string,
    epicId: string,
    dto: UpdateEpicDto,
    userId: string,
  ): Promise<EpicView> {
    const epic = await this.findEpic(projectId, epicId, userId);
    if (dto.name !== undefined) {
      await this.assertEpicNameFree(projectId, dto.name, epicId);
    }
    // Assigned field by field rather than with Object.assign: the DTO instance
    // carries every declared key, so assigning it whole would write `undefined`
    // over the fields this PATCH left out. Same trap `updateTask` filters for.
    if (dto.name !== undefined) epic.name = dto.name.trim();
    if (dto.color !== undefined) epic.color = dto.color;
    if (dto.description !== undefined) {
      epic.description = dto.description.trim() || null;
    }
    const saved = await this.epicRepo.save(epic);
    const counts = await this.countTasksByEpic(projectId);
    return { ...saved, taskCount: counts.get(saved.id) ?? 0 };
  }

  /**
   * Deleting an epic does not delete its work. The foreign key clears `epicId`
   * on every task pointing at it, on every board, and the tasks stay where they
   * are — which is why the confirmation the client shows has to say so.
   */
  async removeEpic(
    projectId: string,
    epicId: string,
    userId: string,
  ): Promise<void> {
    const epic = await this.findEpic(projectId, epicId, userId);
    await this.epicRepo.remove(epic);
  }

  private async findEpic(
    projectId: string,
    epicId: string,
    userId: string,
  ): Promise<KanbanEpic> {
    await this.projectsService.findOne(projectId, userId);
    const epic = await this.epicRepo.findOne({
      where: { id: epicId, projectId },
    });
    if (!epic) throw new NotFoundException('Epic not found');
    return epic;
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
    };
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
    const [views, commentCounts] = await Promise.all([
      this.toTaskViews(tasks),
      this.countCommentsByTask(tasks.map((t) => t.id)),
    ]);
    return views.map((task) => ({
      ...task,
      subtaskCount: counts.get(task.id) ?? 0,
      commentCount: commentCounts.get(task.id) ?? 0,
    }));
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
    await this.assertAssignable(projectId, dto.assigneeUserId);
    // No id yet, so nothing to self-block or cycle through — only the "same
    // project" half of the check can apply here.
    await this.assertBlockerAllowed(projectId, '', dto.blockedByTaskId);
    await this.assertEpicAllowed(projectId, dto.epicId);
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
        assigneeUserId: dto.assigneeUserId ?? null,
        dueDate: dto.dueDate ?? null,
        blockedByTaskId: dto.blockedByTaskId ?? null,
        epicId: dto.epicId ?? null,
        position,
      }),
    );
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
    await this.assertAssignable(projectId, dto.assigneeUserId);
    await this.assertBlockerAllowed(projectId, taskId, dto.blockedByTaskId);
    await this.assertEpicAllowed(projectId, dto.epicId);
    // ValidationPipe hands back a DTO instance carrying every declared field as
    // an own key, so a PATCH of one field would otherwise assign `undefined`
    // over the rest and blank them out in the response.
    Object.assign(
      task,
      Object.fromEntries(
        Object.entries(dto).filter(([, value]) => value !== undefined),
      ),
    );
    // A markdown-only writer (the AI tools, MCP) has replaced the body, so the
    // stored block document is now stale — drop it and let the editor reparse.
    if (dto.description !== undefined && dto.descriptionJson === undefined) {
      task.descriptionJson = null;
    }
    if (
      dto.technicalNotes !== undefined &&
      dto.technicalNotesJson === undefined
    ) {
      task.technicalNotesJson = null;
    }
    const saved = await this.taskRepo.save(task);
    return (await this.toTaskViews([saved]))[0];
  }

  /**
   * A move stays inside one board: the destination column is resolved against
   * `boardId` and `boardId` itself is never written. Worth knowing before adding
   * a cross-board move — one that crossed into another project would have to
   * clear `epicId` and `blockedByTaskId`, which both point within a project.
   */
  async moveTask(
    projectId: string,
    boardId: string,
    taskId: string,
    dto: MoveTaskDto,
    userId: string,
  ): Promise<TaskView> {
    await this.findBoard(projectId, boardId, userId);
    const task = await this.findTask(boardId, taskId);
    await this.findColumn(boardId, dto.columnId);
    task.columnId = dto.columnId;
    task.position = dto.position;
    const saved = await this.taskRepo.save(task);
    // Returns the same view every other task write returns. It used to hand
    // back the raw row, which meant a dragged card came back without its
    // assignee, blocker or epic resolved — a shape the client's own type had
    // never matched.
    return (await this.toTaskViews([saved]))[0];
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
      comments: comments.map((c) => this.toCommentView(c)),
    };
  }

  /** The only place a comment row becomes a comment the client can see. */
  private toCommentView(comment: KanbanTaskComment): CommentWithUser {
    return {
      id: comment.id,
      taskId: comment.taskId,
      userId: comment.userId,
      agentName: comment.agentName,
      content: comment.content,
      contentJson: comment.contentJson,
      kind: comment.kind,
      editedAt: comment.editedAt,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
      user: comment.user
        ? {
            id: comment.user.id,
            firstName: comment.user.firstName,
            lastName: comment.user.lastName,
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
    const comment = await this.commentRepo.save(
      this.commentRepo.create({
        taskId,
        userId,
        content: dto.content,
        contentJson: dto.contentJson ?? null,
      }),
    );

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

  /**
   * Turns a tool's `epicName` into an epic id, on the same three-way contract
   * as the blocker above: undefined said nothing, an empty string clears the
   * epic, a name resolves or throws.
   */
  private async resolveEpicParam(
    projectId: string,
    params: Record<string, unknown>,
  ): Promise<string | null | undefined> {
    const name = params.epicName;
    if (name === undefined) return undefined;
    if (typeof name !== 'string' || !name.trim()) return null;
    return (await this.findEpicByName(projectId, name)).id;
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
        const epicId = (await this.resolveEpicParam(projectId, params)) ?? null;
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
            epicId,
            title: params.title as string,
            description: (params.description as string) ?? null,
            technicalNotes: (params.technicalNotes as string) ?? null,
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
        const epic = await this.resolveEpicParam(projectId, params);
        if (epic !== undefined) task.epicId = epic;
        // Markdown-only writers: the stored block document is stale the moment
        // the text behind it changes, and it is what the editor renders.
        if (params.description !== undefined) {
          task.description = (params.description as string) ?? null;
          task.descriptionJson = null;
        }
        if (params.technicalNotes !== undefined) {
          task.technicalNotes = (params.technicalNotes as string) ?? null;
          task.technicalNotesJson = null;
        }
        const updated = await this.taskRepo.save(task);
        return JSON.stringify(updated);
      }

      case 'move_task': {
        const columnId = params.columnId as string;
        const task = await this.resolveTaskParam(projectId, params);
        await this.findColumnByBoard(columnId, task.boardId);
        task.columnId = columnId;
        // Dropping it at the bottom is the sane default for a caller that only
        // said which column it belongs in.
        task.position =
          (sanitize(params.position) as number) ??
          (await this.nextTaskPosition(columnId));
        const updated = await this.taskRepo.save(task);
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
          subtasks: (await this.withSubtaskCounts(boardTasks)).filter(
            (t) => t.parentTaskId === taskId,
          ),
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

      case 'list_epics': {
        const epics = await this.epicRepo.find({
          where: { projectId },
          order: { createdAt: 'ASC' },
        });
        const counts = await this.countTasksByEpic(projectId);
        return JSON.stringify(
          epics.map((epic) => ({
            ...epic,
            taskCount: counts.get(epic.id) ?? 0,
          })),
        );
      }

      case 'create_epic': {
        const name = ((params.name as string) ?? '').trim();
        // Idempotent by name, which is what makes this safe to hand an agent:
        // two runs of the same instruction file into one epic rather than
        // leaving the project full of near-duplicates.
        const existing = await this.epicRepo
          .createQueryBuilder('epic')
          .where('epic.projectId = :projectId', { projectId })
          .andWhere('UPPER(epic.name) = :name', { name: name.toUpperCase() })
          .getOne();
        if (existing) return JSON.stringify(existing);

        const color = params.color as EpicColor | undefined;
        if (color && !isEpicColor(color)) {
          return JSON.stringify({
            error: `Unknown colour: ${color}. Available: ${EPIC_COLORS.join(', ')}`,
          });
        }
        const epic = await this.epicRepo.save(
          this.epicRepo.create({
            projectId,
            name,
            color: color ?? 'slate',
            description: (sanitize(params.description) as string) ?? null,
          }),
        );
        return JSON.stringify(epic);
      }

      default:
        return JSON.stringify({
          error: `Unknown action: ${action}. Available: list_boards, get_board, create_board, update_board, delete_board, create_column, update_column, delete_column, create_task, update_task, move_task, delete_task, get_task, create_comment, list_epics, create_epic`,
        });
    }
  }
}
