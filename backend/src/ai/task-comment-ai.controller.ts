import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';
import { TaskCommentAiService } from './task-comment-ai.service';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

/**
 * Sits on the kanban path rather than the chat one: from the client's side
 * this is part of a task's comment thread, not a chat session.
 */
@Controller('api/projects/:projectId/kanban')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
@RequireModule('kanban')
export class TaskCommentAiController {
  constructor(private readonly taskCommentAi: TaskCommentAiService) {}

  /**
   * Kicks off an answer to the newest comment on the task, which must mention
   * `@ai`. Returns as soon as the run is accepted — the answer itself lands on
   * the board's event stream, so it arrives whether or not the tab that asked
   * for it is still open.
   */
  @Post('boards/:boardId/tasks/:taskId/ai-reply')
  @HttpCode(HttpStatus.ACCEPTED)
  reply(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.taskCommentAi.requestReply(
      projectId,
      boardId,
      taskId,
      req.user.id,
    );
  }
}
