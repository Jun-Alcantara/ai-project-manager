import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
  ParseIntPipe,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';
import { KanbanService } from './kanban.service';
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

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

@Controller('api/projects/:projectId/kanban')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
@RequireModule('kanban')
export class KanbanController {
  constructor(private readonly kanbanService: KanbanService) {}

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

  @Get('boards/:boardId/tasks/:taskId/documents')
  listTaskDocuments(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.listTaskDocuments(
      projectId,
      boardId,
      taskId,
      req.user.id,
    );
  }

  // Addressed by id alone, without the board, so the viewer URL stays short
  // enough to paste. Ownership is re-derived inside the service.
  @Get('documents/:documentId')
  getDocument(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.getDocument(projectId, documentId, req.user.id);
  }

  @Get('documents/:documentId/revisions')
  listDocumentRevisions(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.listDocumentRevisions(
      projectId,
      documentId,
      req.user.id,
    );
  }

  @Get('documents/:documentId/revisions/:version')
  getDocumentRevision(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Param('version', ParseIntPipe) version: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.getDocumentRevision(
      projectId,
      documentId,
      version,
      req.user.id,
    );
  }

  @Delete('documents/:documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteDocument(
    @Param('projectId') projectId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.kanbanService.deleteDocument(
      projectId,
      documentId,
      req.user.id,
    );
  }
}
