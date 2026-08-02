import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { User } from '../entities/user.entity';
import { KanbanBoard } from '../entities/kanban-board.entity';
import { KanbanColumn } from '../entities/kanban-column.entity';
import { KanbanTask } from '../entities/kanban-task.entity';
import { KanbanTaskComment } from '../entities/kanban-task-comment.entity';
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
}

export interface CommentWithUser {
  id: string;
  taskId: string;
  userId: string | null;
  content: string;
  createdAt: Date;
  updatedAt: Date;
  user: { id: string; firstName: string; lastName: string } | null;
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
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly projectsService: ProjectsService,
  ) {}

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
        technicalNotes: dto.technicalNotes ?? null,
        technicalNotesJson: dto.technicalNotesJson ?? null,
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
    return {
      task: (await this.toTaskViews([task]))[0],
      subtasks,
      ancestors: this.buildAncestors(boardTasks, task),
      comments: comments.map((c) => ({
        id: c.id,
        taskId: c.taskId,
        userId: c.userId,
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
    return {
      id: fresh.id,
      taskId: fresh.taskId,
      userId: fresh.userId,
      content: fresh.content,
      createdAt: fresh.createdAt,
      updatedAt: fresh.updatedAt,
      user: fresh.user
        ? {
            id: fresh.user.id,
            firstName: fresh.user.firstName,
            lastName: fresh.user.lastName,
          }
        : null,
    };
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
    return comments.map((c) => ({
      id: c.id,
      taskId: c.taskId,
      userId: c.userId,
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
    }));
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
            technicalNotes: (params.technicalNotes as string) ?? null,
            position,
          }),
        );
        return JSON.stringify(task);
      }

      case 'update_task': {
        const boardId = params.boardId as string;
        const taskId = params.taskId as string;
        await this.findBoardByProject(boardId, projectId);
        const task = await this.findTaskByBoard(taskId, boardId);
        if (params.title !== undefined) task.title = params.title as string;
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
        return JSON.stringify({
          task,
          subtasks: (await this.withSubtaskCounts(boardTasks)).filter(
            (t) => t.parentTaskId === taskId,
          ),
          ancestors: this.buildAncestors(boardTasks, task),
          comments: comments.map((c) => ({
            id: c.id,
            taskId: c.taskId,
            userId: c.userId,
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

      default:
        return JSON.stringify({
          error: `Unknown action: ${action}. Available: list_boards, get_board, create_board, update_board, delete_board, create_column, update_column, delete_column, create_task, update_task, move_task, delete_task, get_task, create_comment`,
        });
    }
  }
}
