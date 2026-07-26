import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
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

export interface BoardWithContent extends KanbanBoard {
  columns: (KanbanColumn & { tasks: KanbanTask[] })[];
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
    private readonly projectsService: ProjectsService,
  ) {}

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
    return {
      ...board,
      columns: columns.map((column) => ({
        ...column,
        tasks: tasks.filter((task) => task.columnId === column.id),
      })),
    };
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
  ): Promise<KanbanTask> {
    await this.findBoard(projectId, boardId, userId);
    await this.findColumn(boardId, dto.columnId);
    const position =
      dto.position ?? (await this.nextTaskPosition(dto.columnId));
    return this.taskRepo.save(
      this.taskRepo.create({
        boardId,
        columnId: dto.columnId,
        title: dto.title,
        description: dto.description ?? null,
        position,
      }),
    );
  }

  async updateTask(
    projectId: string,
    boardId: string,
    taskId: string,
    dto: UpdateTaskDto,
    userId: string,
  ): Promise<KanbanTask> {
    await this.findBoard(projectId, boardId, userId);
    const task = await this.findTask(boardId, taskId);
    Object.assign(task, dto);
    return this.taskRepo.save(task);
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
  ): Promise<{ task: KanbanTask; comments: CommentWithUser[] }> {
    await this.findBoard(projectId, boardId, userId);
    const task = await this.findTask(boardId, taskId);
    const comments = await this.commentRepo.find({
      where: { taskId },
      relations: { user: true },
      order: { createdAt: 'ASC' },
    });
    return {
      task,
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
      where: { columnId },
      order: { position: 'DESC' },
    });
    return (last?.position ?? 0) + POSITION_STEP;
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
        return JSON.stringify({
          ...board,
          columns: columns.map((col) => ({
            ...col,
            tasks: tasks.filter((t) => t.columnId === col.id),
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
        const position =
          (sanitize(params.position) as number) ??
          (await this.nextTaskPosition(columnId));
        const task = await this.taskRepo.save(
          this.taskRepo.create({
            boardId,
            columnId,
            title: params.title as string,
            description: (params.description as string) ?? null,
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
        return JSON.stringify({
          task,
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
