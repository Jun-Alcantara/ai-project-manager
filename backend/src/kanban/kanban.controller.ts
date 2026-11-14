import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Param,
  Body,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';
import { KanbanService } from './kanban.service';
import { TaskEmbeddingService } from '../embeddings/task-embedding.service';
import { ShortLinksService } from './short-links.service';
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
  SetBoardRepositoriesDto,
} from './dto/kanban.dto';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

/** Where a code is served from — the app's own domain, not the API's. */
function shortUrl(code: string): string {
  const base = (process.env.FRONTEND_URL ?? 'http://localhost:3000').replace(
    /\/$/,
    '',
  );
  return `${base}/s/${code}`;
}

@Controller('api/projects/:projectId/kanban')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
@RequireModule('kanban')
export class KanbanController {
  constructor(
    private readonly kanbanService: KanbanService,
    private readonly taskEmbeddings: TaskEmbeddingService,
    private readonly shortLinks: ShortLinksService,
  ) {}

  /**
   * Every task in the project, across every board. Declared before the
   * `boards/...` routes it does not overlap only for readability — it is what
   * the "Blocked By" picker reads, and a dependency is not board-scoped.
   */
  @Get('tasks')
  listProjectTasks(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.listProjectTasks(projectId, req.user.id);
  }

  /**
   * The whole project's kanban in one payload — every board with its columns
   * and tags, and every top-level card across all of them. What the project
   * kanban home reads instead of one board request per board.
   *
   * `overview` is a literal segment and cannot shadow `boards` or `tasks`, so
   * it sits here with the other non-board routes.
   */
  @Get('overview')
  getProjectOverview(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.getProjectOverview(projectId, req.user.id);
  }

  @Get('boards')
  listBoards(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.listBoards(projectId, req.user.id);
  }

  @Post('boards')
  createBoard(
    @Param('projectId') projectId: string,
    @Body() dto: CreateBoardDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.createBoard(projectId, dto, req.user.id);
  }

  @Get('boards/:boardId')
  getBoard(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.getBoard(projectId, boardId, req.user.id);
  }

  @Patch('boards/:boardId')
  updateBoard(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Body() dto: UpdateBoardDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.updateBoard(projectId, boardId, dto, req.user.id);
  }

  @Delete('boards/:boardId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeBoard(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.removeBoard(projectId, boardId, req.user.id);
  }

  @Get('boards/:boardId/repositories')
  listBoardRepositories(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.listBoardRepositories(
      projectId,
      boardId,
      req.user.id,
    );
  }

  /**
   * Behind General Settings and owner-only, exactly like the project-level
   * `PUT /api/projects/:id/repositories` it sits beside. The route-level
   * decorator replaces the controller's `kanban` requirement.
   */
  @RequireModule('general_settings')
  @Put('boards/:boardId/repositories')
  setBoardRepositories(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Body() dto: SetBoardRepositoriesDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.setBoardRepositories(
      projectId,
      boardId,
      dto,
      req.user.id,
    );
  }

  @Post('boards/:boardId/columns')
  createColumn(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Body() dto: CreateColumnDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.createColumn(
      projectId,
      boardId,
      dto,
      req.user.id,
    );
  }

  @Patch('boards/:boardId/columns/:columnId')
  updateColumn(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('columnId') columnId: string,
    @Body() dto: UpdateColumnDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.updateColumn(
      projectId,
      boardId,
      columnId,
      dto,
      req.user.id,
    );
  }

  @Delete('boards/:boardId/columns/:columnId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeColumn(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('columnId') columnId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.removeColumn(
      projectId,
      boardId,
      columnId,
      req.user.id,
    );
  }

  /**
   * The board's tags. Also returned inside `getBoard`, which is what the board
   * page reads — this is for the Manage Tags dialog refreshing its own list
   * after an edit, without pulling every column and card down again.
   */
  @Get('boards/:boardId/tags')
  listTags(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.listTags(projectId, boardId, req.user.id);
  }

  @Post('boards/:boardId/tags')
  createTag(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Body() dto: CreateTagDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.createTag(projectId, boardId, dto, req.user.id);
  }

  @Patch('boards/:boardId/tags/:tagId')
  updateTag(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('tagId') tagId: string,
    @Body() dto: UpdateTagDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.updateTag(
      projectId,
      boardId,
      tagId,
      dto,
      req.user.id,
    );
  }

  @Delete('boards/:boardId/tags/:tagId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeTag(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('tagId') tagId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.removeTag(projectId, boardId, tagId, req.user.id);
  }

  @Post('boards/:boardId/tasks')
  createTask(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Body() dto: CreateTaskDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.createTask(projectId, boardId, dto, req.user.id);
  }

  @Patch('boards/:boardId/tasks/:taskId')
  updateTask(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Body() dto: UpdateTaskDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.updateTask(
      projectId,
      boardId,
      taskId,
      dto,
      req.user.id,
    );
  }

  @Patch('boards/:boardId/tasks/:taskId/move')
  moveTask(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Body() dto: MoveTaskDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.moveTask(
      projectId,
      boardId,
      taskId,
      dto,
      req.user.id,
    );
  }

  /**
   * Moves a card to a different board in the same project. Beside `/move` so
   * the difference between reordering a card and rehoming it is visible to the
   * next reader: a move stays on one board, a transfer rewrites everything on
   * the card that names one.
   */
  @Patch('boards/:boardId/tasks/:taskId/transfer')
  transferTask(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Body() dto: TransferTaskDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.transferTask(
      projectId,
      boardId,
      taskId,
      dto,
      req.user.id,
    );
  }

  /**
   * Clears a failed draft's banner, leaving an ordinary card. Nothing is
   * retried — the note is still the title, so the card already works.
   */
  @Patch('boards/:boardId/tasks/:taskId/draft-error')
  @HttpCode(HttpStatus.OK)
  dismissDraftError(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.dismissDraftError(
      projectId,
      boardId,
      taskId,
      req.user.id,
    );
  }

  @Delete('boards/:boardId/tasks/:taskId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeTask(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.removeTask(
      projectId,
      boardId,
      taskId,
      req.user.id,
    );
  }

  @Get('boards/:boardId/tasks/:taskId')
  getTask(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.getTask(projectId, boardId, taskId, req.user.id);
  }

  /**
   * The short code for this task's deep link, minted on first use.
   *
   * Lives on the guarded controller on purpose: `getTask` below is what proves
   * the caller can see the ticket, and the same project/board resolution
   * applies here. Note that nothing in the request names a URL — the caller
   * asks for "a link to this task" and the server decides where that points.
   * Accepting a target from the client would be an open redirect on our own
   * domain.
   */
  @Post('boards/:boardId/tasks/:taskId/share-link')
  async createShareLink(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    // Throws if this person cannot open the task, which is the access check.
    await this.kanbanService.getTask(projectId, boardId, taskId, req.user.id);
    const link = await this.shortLinks.getOrCreateForTask(taskId, req.user.id);
    return { code: link.code, url: shortUrl(link.code) };
  }

  /**
   * Index this task for semantic search. Deliberately explicit rather than a
   * hook on save: embedding costs an API call, so the user decides when it
   * happens. Runs inline and returns the finished state — there is nothing to
   * poll.
   */
  @Post('boards/:boardId/tasks/:taskId/embed')
  embedTask(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.taskEmbeddings.embedTask(
      projectId,
      boardId,
      taskId,
      req.user.id,
    );
  }

  @Post('boards/:boardId/tasks/:taskId/comments')
  createComment(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Body() dto: CreateTaskCommentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.createComment(
      projectId,
      boardId,
      taskId,
      dto,
      req.user.id,
    );
  }

  @Get('boards/:boardId/tasks/:taskId/comments')
  listComments(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.listComments(
      projectId,
      boardId,
      taskId,
      req.user.id,
    );
  }

  @Patch('boards/:boardId/tasks/:taskId/comments/:commentId')
  updateComment(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Param('commentId') commentId: string,
    @Body() dto: UpdateTaskCommentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.updateComment(
      projectId,
      boardId,
      taskId,
      commentId,
      dto,
      req.user.id,
    );
  }

  @Delete('boards/:boardId/tasks/:taskId/comments/:commentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteComment(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Param('commentId') commentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.deleteComment(
      projectId,
      boardId,
      taskId,
      commentId,
      req.user.id,
    );
  }
}
