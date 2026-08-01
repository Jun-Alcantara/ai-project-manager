import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager, In, IsNull, Repository } from 'typeorm';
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

/** The assignee fields safe to expose — never the raw User row. */
export interface TaskAssignee {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
}

export type TaskView = Omit<KanbanTask, 'assignee'> & {
  assignee: TaskAssignee | null;
};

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
export class KanbanService {
  constructor(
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

  private toTaskView(
    task: KanbanTask,
    assignees: Map<string, TaskAssignee>,
  ): TaskView {
    // Drop the relation property so a full User row can never be serialized.
    const { assignee: _relation, ...rest } = task;
    return {
      ...rest,
      assignee: task.assigneeUserId
        ? (assignees.get(task.assigneeUserId) ?? null)
        : null,
    };
  }

  private async toTaskViews(tasks: KanbanTask[]): Promise<TaskView[]> {
    const assignees = await this.loadAssignees(tasks);
    return tasks.map((task) => this.toTaskView(task, assignees));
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
        title: dto.title,
        description: dto.description ?? null,
        descriptionJson: dto.descriptionJson ?? null,
        assigneeUserId: dto.assigneeUserId ?? null,
        dueDate: dto.dueDate ?? null,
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

  async executeToolAction(
    projectId: string,
    action: string,
    params: Record<string, unknown>,
    userId?: string,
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
            title: params.title as string,
            description: (params.description as string) ?? null,
            position,
          }),
        );
        return JSON.stringify({
          ...task,
          _link: this.boardUrl(projectId, boardId, task.id),
        });
      }

      case 'update_task': {
        const boardId = params.boardId as string;
        const taskId = params.taskId as string;
        await this.findBoardByProject(boardId, projectId);
        const task = await this.findTaskByBoard(taskId, boardId);
        if (params.title !== undefined) task.title = params.title as string;
        if (params.description !== undefined)
          task.description = (params.description as string) ?? null;
        const updated = await this.taskRepo.save(task);
        return JSON.stringify(updated);
      }

      case 'move_task': {
        const boardId = params.boardId as string;
        const taskId = params.taskId as string;
        const columnId = params.columnId as string;
        await this.findBoardByProject(boardId, projectId);
        const task = await this.findTaskByBoard(taskId, boardId);
        await this.findColumnByBoard(columnId, boardId);
        task.columnId = columnId;
        task.position = params.position as number;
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
        const boardId = params.boardId as string;
        const taskId = params.taskId as string;
        await this.findBoardByProject(boardId, projectId);
        const task = await this.findTaskByBoard(taskId, boardId);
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
        return JSON.stringify({
          task,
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
        const boardId = params.boardId as string;
        const taskId = params.taskId as string;
        await this.findBoardByProject(boardId, projectId);
        await this.findTaskByBoard(taskId, boardId);
        const comment = await this.commentRepo.save(
          this.commentRepo.create({
            taskId,
            userId: userId ?? null,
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
