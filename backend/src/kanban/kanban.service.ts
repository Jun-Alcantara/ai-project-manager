import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager, In, IsNull, Repository } from 'typeorm';
import { Project } from '../entities/project.entity';
import { User } from '../entities/user.entity';
import { KanbanBoard } from '../entities/kanban-board.entity';
import { KanbanColumn } from '../entities/kanban-column.entity';
import { KanbanTask } from '../entities/kanban-task.entity';
import { KanbanTaskComment } from '../entities/kanban-task-comment.entity';
import { KanbanTaskDocument } from '../entities/kanban-task-document.entity';
import { KanbanTaskDocumentRevision } from '../entities/kanban-task-document-revision.entity';
import { ProjectsService } from '../projects/projects.service';
import {
  CreateBoardDto,
  UpdateBoardDto,
  CreateColumnDto,
  UpdateColumnDto,
  CreateTaskDto,
  UpdateTaskDto,
  MoveTaskDto,
  CreateTaskCommentDto,
} from './dto/kanban.dto';

const POSITION_STEP = 1024;
const DEFAULT_COLUMNS = ['To Do', 'In Progress', 'Done'];

/** Generous for research notes, small enough that a task open stays cheap. */
export const MAX_DOCUMENT_BYTES = 256 * 1024;
const DOCUMENT_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_DOCUMENT_TITLE_LENGTH = 200;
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

export type TaskView = Omit<KanbanTask, 'assignee' | 'blockedBy'> & {
  assignee: TaskAssignee | null;
  blockedBy: TaskBlocker | null;
};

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

export type TaskWithSubtaskCount = TaskView & { subtaskCount: number };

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
  /** Every document on the task, including ones whose comment is gone. */
  documents: TaskDocumentSummary[];
}

export interface CommentWithUser {
  id: string;
  taskId: string;
  userId: string | null;
  /** Set when the comment came from an agent: the name of its MCP token. */
  agentName: string | null;
  content: string;
  createdAt: Date;
  updatedAt: Date;
  user: { id: string; firstName: string; lastName: string } | null;
  documents: TaskDocumentSummary[];
}

/** A context document without its body — safe to load on every task open. */
export interface TaskDocumentSummary {
  id: string;
  taskId: string;
  commentId: string | null;
  slug: string;
  title: string;
  byteSize: number;
  version: number;
  authorUserId: string | null;
  author: { id: string; firstName: string; lastName: string } | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TaskDocumentDetail extends TaskDocumentSummary {
  content: string;
  task: { id: string; title: string; boardId: string };
}

export interface TaskDocumentRevisionSummary {
  version: number;
  title: string;
  byteSize: number;
  authorUserId: string | null;
  createdAt: Date;
}

export interface TaskDocumentRevisionDetail extends TaskDocumentRevisionSummary {
  content: string;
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
    @InjectRepository(KanbanTaskDocument)
    private readonly documentRepo: Repository<KanbanTaskDocument>,
    @InjectRepository(KanbanTaskDocumentRevision)
    private readonly revisionRepo: Repository<KanbanTaskDocumentRevision>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly projectsService: ProjectsService,
    private readonly configService: ConfigService,
    private readonly dataSource: DataSource,
  ) {}

  private frontendUrl(): string {
    return (
      this.configService.get<string>('FRONTEND_URL') ?? 'http://localhost:3000'
    ).replace(/\/+$/, '');
  }

  /** The web page a context document is read on. */
  private documentUrl(projectId: string, documentId: string): string {
    return `${this.frontendUrl()}/projects/${projectId}/documents/${documentId}`;
  }

  /** A board, or a board with one task's modal already open. */
  private boardUrl(
    projectId: string,
    boardId: string,
    taskId?: string,
  ): string {
    const base = `${this.frontendUrl()}/projects/${projectId}/kanban/${boardId}`;
    return taskId ? `${base}?taskId=${taskId}` : base;
  }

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

  private toTaskView(
    task: KanbanTask,
    assignees: Map<string, TaskAssignee>,
    blockers: Map<string, TaskBlocker>,
  ): TaskView {
    // Drop the relation properties so neither a full User row nor a whole
    // blocking task can ride along in the response.
    const { assignee: _assignee, blockedBy: _blockedBy, ...rest } = task;
    return {
      ...rest,
      assignee: task.assigneeUserId
        ? (assignees.get(task.assigneeUserId) ?? null)
        : null,
      blockedBy: task.blockedByTaskId
        ? (blockers.get(task.blockedByTaskId) ?? null)
        : null,
    };
  }

  private async toTaskViews(tasks: KanbanTask[]): Promise<TaskView[]> {
    const [assignees, blockers] = await Promise.all([
      this.loadAssignees(tasks),
      this.loadBlockers(tasks),
    ]);
    return tasks.map((task) => this.toTaskView(task, assignees, blockers));
  }

  /** The comment shape the API exposes — never the raw User row. */
  private toCommentView(
    comment: KanbanTaskComment,
    documents: TaskDocumentSummary[] = [],
  ): CommentWithUser {
    return {
      id: comment.id,
      taskId: comment.taskId,
      userId: comment.userId,
      agentName: comment.agentName,
      content: comment.content,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
      user: comment.user
        ? {
            id: comment.user.id,
            firstName: comment.user.firstName,
            lastName: comment.user.lastName,
          }
        : null,
      documents,
    };
  }

  private toDocumentSummary(
    document: KanbanTaskDocument,
    author?: { id: string; firstName: string; lastName: string } | null,
  ): TaskDocumentSummary {
    return {
      id: document.id,
      taskId: document.taskId,
      commentId: document.commentId,
      slug: document.slug,
      title: document.title,
      byteSize: document.byteSize,
      version: document.version,
      authorUserId: document.authorUserId,
      author: author ?? null,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
    };
  }

  /**
   * Summaries for a task, deliberately without `content` — a document can be
   * 256 KB and this runs on every task open.
   */
  private async loadTaskDocuments(
    taskId: string,
  ): Promise<TaskDocumentSummary[]> {
    const documents = await this.documentRepo.find({
      where: { taskId },
      select: {
        id: true,
        taskId: true,
        commentId: true,
        slug: true,
        title: true,
        byteSize: true,
        version: true,
        authorUserId: true,
        createdAt: true,
        updatedAt: true,
      },
      order: { createdAt: 'ASC' },
    });
    const authors = await this.loadDocumentAuthors(documents);
    return documents.map((document) =>
      this.toDocumentSummary(
        document,
        document.authorUserId
          ? (authors.get(document.authorUserId) ?? null)
          : null,
      ),
    );
  }

  private async loadDocumentAuthors(
    documents: KanbanTaskDocument[],
  ): Promise<Map<string, { id: string; firstName: string; lastName: string }>> {
    const ids = [
      ...new Set(
        documents
          .map((document) => document.authorUserId)
          .filter((id): id is string => !!id),
      ),
    ];
    if (ids.length === 0) return new Map();

    const users = await this.userRepo.find({ where: { id: In(ids) } });
    return new Map(
      users.map((user) => [
        user.id,
        { id: user.id, firstName: user.firstName, lastName: user.lastName },
      ]),
    );
  }

  /** Groups a task's documents by the comment that shows them. */
  private groupDocumentsByComment(
    documents: TaskDocumentSummary[],
  ): Map<string, TaskDocumentSummary[]> {
    const grouped = new Map<string, TaskDocumentSummary[]>();
    for (const document of documents) {
      if (!document.commentId) continue;
      const existing = grouped.get(document.commentId);
      if (existing) existing.push(document);
      else grouped.set(document.commentId, [document]);
    }
    return grouped;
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

  /** Annotates each task with its assignee and how many direct children it has. */
  private async withSubtaskCounts(
    tasks: KanbanTask[],
  ): Promise<TaskWithSubtaskCount[]> {
    const counts = new Map<string, number>();
    for (const task of tasks) {
      if (!task.parentTaskId) continue;
      counts.set(task.parentTaskId, (counts.get(task.parentTaskId) ?? 0) + 1);
    }
    const views = await this.toTaskViews(tasks);
    return views.map((task) => ({
      ...task,
      subtaskCount: counts.get(task.id) ?? 0,
    }));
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
    task.columnId = dto.columnId;
    task.position = dto.position;
    return this.taskRepo.save(task);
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
    const documents = await this.loadTaskDocuments(taskId);
    const byComment = this.groupDocumentsByComment(documents);
    return {
      task: (await this.toTaskViews([task]))[0],
      subtasks,
      ancestors: this.buildAncestors(boardTasks, task),
      comments: comments.map((c) =>
        this.toCommentView(c, byComment.get(c.id) ?? []),
      ),
      documents,
    };
  }

  async createComment(
    projectId: string,
    boardId: string,
    taskId: string,
    dto: CreateTaskCommentDto,
    userId: string,
  ): Promise<CommentWithUser> {
    await this.findBoard(projectId, boardId, userId);
    await this.findTask(boardId, taskId);
    const comment = await this.commentRepo.save(
      this.commentRepo.create({ taskId, userId, content: dto.content }),
    );
    const fresh = await this.commentRepo.findOne({
      where: { id: comment.id },
      relations: { user: true },
    });
    if (!fresh) throw new NotFoundException('Comment not found');
    return this.toCommentView(fresh);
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
    const byComment = this.groupDocumentsByComment(
      await this.loadTaskDocuments(taskId),
    );
    return comments.map((c) =>
      this.toCommentView(c, byComment.get(c.id) ?? []),
    );
  }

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
    if (comment.userId !== userId) {
      throw new NotFoundException('Comment not found');
    }
    await this.commentRepo.remove(comment);
  }

  private slugifyDocumentTitle(title: string): string {
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64)
      .replace(/-+$/, '');
    return slug || 'context';
  }

  /**
   * Everything is checked before a single row is written, so a rejected call
   * can never leave a comment promising a document that does not exist.
   */
  private validateDocumentInput(params: {
    slug?: string | null;
    title: string;
    content: string;
  }): { slug: string; title: string; content: string; byteSize: number } {
    const title = (params.title ?? '').trim();
    if (!title) {
      throw new BadRequestException('Document title is required');
    }
    if (title.length > MAX_DOCUMENT_TITLE_LENGTH) {
      throw new BadRequestException(
        `Document title is ${title.length} characters; the limit is ${MAX_DOCUMENT_TITLE_LENGTH}.`,
      );
    }

    const slug = (params.slug ?? '').trim() || this.slugifyDocumentTitle(title);
    if (!DOCUMENT_SLUG_PATTERN.test(slug)) {
      throw new BadRequestException(
        `Invalid slug "${slug}". Use lowercase letters, digits and hyphens, starting with a letter or digit, up to 64 characters.`,
      );
    }

    const content = params.content ?? '';
    if (!content.trim()) {
      throw new BadRequestException('Document content is required');
    }
    const byteSize = Buffer.byteLength(content, 'utf8');
    if (byteSize > MAX_DOCUMENT_BYTES) {
      throw new BadRequestException(
        `Document is ${Math.round(byteSize / 1024)} KB; the limit is ${MAX_DOCUMENT_BYTES / 1024} KB. Trim it or split it into two documents.`,
      );
    }

    return { slug, title, content, byteSize };
  }

  /**
   * Creates a document, or replaces one already filed under the same slug.
   *
   * A supersede parks the outgoing text in `kanban_task_document_revisions`
   * inside the same transaction, so a version can never advance without leaving
   * its predecessor behind. The id is stable across versions, which is what
   * keeps an already-shared URL pointing at the refreshed content.
   */
  private async upsertTaskDocumentWith(
    manager: EntityManager,
    params: {
      taskId: string;
      slug?: string | null;
      title: string;
      content: string;
      commentId?: string | null;
      authorUserId?: string | null;
      expectedVersion?: number | null;
    },
  ): Promise<{ document: KanbanTaskDocument; created: boolean }> {
    const { slug, title, content, byteSize } =
      this.validateDocumentInput(params);

    const documents = manager.getRepository(KanbanTaskDocument);
    const revisions = manager.getRepository(KanbanTaskDocumentRevision);

    const existing = await documents.findOne({
      where: { taskId: params.taskId, slug },
    });

    if (!existing) {
      if (params.expectedVersion != null) {
        throw new BadRequestException(
          `No document with slug "${slug}" on this task yet, so there is no version ${params.expectedVersion} to replace. Omit expectedVersion to create it.`,
        );
      }
      const created = await documents.save(
        documents.create({
          taskId: params.taskId,
          commentId: params.commentId ?? null,
          slug,
          title,
          content,
          byteSize,
          version: 1,
          authorUserId: params.authorUserId ?? null,
        }),
      );
      return { document: created, created: true };
    }

    if (
      params.expectedVersion != null &&
      params.expectedVersion !== existing.version
    ) {
      throw new BadRequestException(
        `Document "${slug}" is at version ${existing.version}, but you read version ${params.expectedVersion}. Call get_document again, re-merge your changes, and retry.`,
      );
    }

    await revisions.save(
      revisions.create({
        documentId: existing.id,
        version: existing.version,
        title: existing.title,
        content: existing.content,
        byteSize: existing.byteSize,
        authorUserId: existing.authorUserId,
      }),
    );

    existing.title = title;
    existing.content = content;
    existing.byteSize = byteSize;
    existing.version += 1;
    // Only re-point when a new comment announced it, so a document written
    // without one keeps the chip it already has.
    if (params.commentId) {
      existing.commentId = params.commentId;
    }
    if (params.authorUserId !== undefined) {
      existing.authorUserId = params.authorUserId ?? null;
    }

    const saved = await documents.save(existing);
    return { document: saved, created: false };
  }

  async listTaskDocuments(
    projectId: string,
    boardId: string,
    taskId: string,
    userId: string,
  ): Promise<TaskDocumentSummary[]> {
    await this.findBoard(projectId, boardId, userId);
    await this.findTask(boardId, taskId);
    return this.loadTaskDocuments(taskId);
  }

  /**
   * Documents are addressed by id alone so the viewer URL stays short, which
   * means ownership is re-derived here: document → task → board → project.
   */
  private async findDocumentForProject(
    projectId: string,
    documentId: string,
    userId: string,
  ): Promise<KanbanTaskDocument> {
    await this.projectsService.findOne(projectId, userId);
    const document = await this.documentRepo.findOne({
      where: { id: documentId },
      relations: { task: { board: true } },
    });
    // 404 rather than 403: a document in another project must not be
    // distinguishable from one that does not exist.
    if (!document || document.task?.board?.projectId !== projectId) {
      throw new NotFoundException('Document not found');
    }
    return document;
  }

  async getDocument(
    projectId: string,
    documentId: string,
    userId: string,
  ): Promise<TaskDocumentDetail> {
    const document = await this.findDocumentForProject(
      projectId,
      documentId,
      userId,
    );
    const authors = await this.loadDocumentAuthors([document]);
    return {
      ...this.toDocumentSummary(
        document,
        document.authorUserId
          ? (authors.get(document.authorUserId) ?? null)
          : null,
      ),
      content: document.content,
      task: {
        id: document.task.id,
        title: document.task.title,
        boardId: document.task.boardId,
      },
    };
  }

  /**
   * Any project member may delete, deliberately unlike `deleteComment`'s
   * author-only rule: documents written by the in-app agent have no author, so
   * an author-only check would make them undeletable.
   */
  async deleteDocument(
    projectId: string,
    documentId: string,
    userId: string,
  ): Promise<void> {
    const document = await this.findDocumentForProject(
      projectId,
      documentId,
      userId,
    );
    await this.documentRepo.remove(document);
  }

  async listDocumentRevisions(
    projectId: string,
    documentId: string,
    userId: string,
  ): Promise<TaskDocumentRevisionSummary[]> {
    await this.findDocumentForProject(projectId, documentId, userId);
    const revisions = await this.revisionRepo.find({
      where: { documentId },
      select: {
        version: true,
        title: true,
        byteSize: true,
        authorUserId: true,
        createdAt: true,
      },
      order: { version: 'DESC' },
    });
    return revisions.map((revision) => ({
      version: revision.version,
      title: revision.title,
      byteSize: revision.byteSize,
      authorUserId: revision.authorUserId,
      createdAt: revision.createdAt,
    }));
  }

  async getDocumentRevision(
    projectId: string,
    documentId: string,
    version: number,
    userId: string,
  ): Promise<TaskDocumentRevisionDetail> {
    await this.findDocumentForProject(projectId, documentId, userId);
    const revision = await this.revisionRepo.findOne({
      where: { documentId, version },
    });
    if (!revision) throw new NotFoundException('Revision not found');
    return {
      version: revision.version,
      title: revision.title,
      byteSize: revision.byteSize,
      authorUserId: revision.authorUserId,
      createdAt: revision.createdAt,
      content: revision.content,
    };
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
      current = current.parentTaskId ? byId.get(current.parentTaskId) : undefined;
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
        return JSON.stringify({
          ...board,
          _link: this.boardUrl(projectId, board.id),
        });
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
        const parentTaskId = sanitize(params.parentTaskId) as string | undefined;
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
            position,
          }),
        );
        return JSON.stringify({
          ...task,
          _link: this.boardUrl(projectId, boardId, task.id),
        });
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
        const documents = await this.loadTaskDocuments(taskId);
        const byComment = this.groupDocumentsByComment(documents);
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
          comments: comments.map((c) =>
            this.toCommentView(c, byComment.get(c.id) ?? []),
          ),
          documents,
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
        return JSON.stringify(comment);
      }

      case 'attach_document': {
        const boardId = this.requireParam(params, 'boardId');
        const taskId = this.requireParam(params, 'taskId');
        const title = this.requireParam(params, 'title');
        const content = this.requireParam(params, 'content');
        await this.findBoardByProject(boardId, projectId);
        await this.findTaskByBoard(taskId, boardId);

        const announcement = (sanitize(params.comment) as string) ?? null;
        const expectedVersion = sanitize(params.expectedVersion) as
          number | undefined;

        // One call does both halves. Split across two, a failure between them
        // leaves a comment promising a document that was never written.
        const { document, created } = await this.dataSource.transaction(
          async (manager) => {
            let commentId: string | null = null;
            if (announcement?.trim()) {
              const comments = manager.getRepository(KanbanTaskComment);
              const saved = await comments.save(
                comments.create({
                  taskId,
                  userId: userId ?? null,
                  content: announcement,
                }),
              );
              commentId = saved.id;
            }
            return this.upsertTaskDocumentWith(manager, {
              taskId,
              slug: (sanitize(params.slug) as string) ?? null,
              title,
              content,
              commentId,
              authorUserId: userId ?? null,
              expectedVersion: expectedVersion ?? null,
            });
          },
        );

        return JSON.stringify({
          id: document.id,
          taskId: document.taskId,
          commentId: document.commentId,
          slug: document.slug,
          title: document.title,
          version: document.version,
          byteSize: document.byteSize,
          created,
          url: this.documentUrl(projectId, document.id),
        });
      }

      case 'list_documents': {
        const boardId = this.requireParam(params, 'boardId');
        const taskId = this.requireParam(params, 'taskId');
        await this.findBoardByProject(boardId, projectId);
        await this.findTaskByBoard(taskId, boardId);
        const documents = await this.loadTaskDocuments(taskId);
        return JSON.stringify(
          documents.map((document) => ({
            ...document,
            url: this.documentUrl(projectId, document.id),
          })),
        );
      }

      case 'get_document': {
        const boardId = this.requireParam(params, 'boardId');
        await this.findBoardByProject(boardId, projectId);
        const documentId = sanitize(params.documentId) as string | undefined;
        const slug = sanitize(params.slug) as string | undefined;
        const taskId = sanitize(params.taskId) as string | undefined;

        let document: KanbanTaskDocument | null = null;
        if (documentId) {
          document = await this.documentRepo.findOne({
            where: { id: documentId },
            relations: { task: true },
          });
        } else if (taskId && slug) {
          document = await this.documentRepo.findOne({
            where: { taskId, slug },
            relations: { task: true },
          });
        } else {
          return JSON.stringify({
            error:
              'get_document needs either documentId, or both taskId and slug.',
          });
        }
        if (!document || document.task?.boardId !== boardId) {
          throw new NotFoundException('Document not found');
        }

        return JSON.stringify({
          id: document.id,
          taskId: document.taskId,
          commentId: document.commentId,
          slug: document.slug,
          title: document.title,
          version: document.version,
          byteSize: document.byteSize,
          authorUserId: document.authorUserId,
          createdAt: document.createdAt,
          updatedAt: document.updatedAt,
          content: document.content,
          url: this.documentUrl(projectId, document.id),
        });
      }

      case 'delete_document': {
        const boardId = this.requireParam(params, 'boardId');
        const documentId = this.requireParam(params, 'documentId');
        await this.findBoardByProject(boardId, projectId);
        const document = await this.documentRepo.findOne({
          where: { id: documentId },
          relations: { task: true },
        });
        if (!document || document.task?.boardId !== boardId) {
          throw new NotFoundException('Document not found');
        }
        await this.documentRepo.remove(document);
        return JSON.stringify({ deleted: true });
      }

      default:
        return JSON.stringify({
          error: `Unknown action: ${action}. Available: list_boards, get_board, create_board, update_board, delete_board, create_column, update_column, delete_column, create_task, update_task, move_task, delete_task, get_task, create_comment, attach_document, list_documents, get_document, delete_document`,
        });
    }
  }

  /**
   * Tool arguments arrive unvalidated — the MCP layer casts and forwards. A
   * missing id would otherwise surface as an opaque TypeORM error.
   */
  private requireParam(params: Record<string, unknown>, name: string): string {
    const value = params[name];
    if (typeof value !== 'string' || !value.trim()) {
      throw new BadRequestException(`${name} is required`);
    }
    return value;
  }
}
