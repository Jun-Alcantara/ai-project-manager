import { Body, Controller, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';
import { TaskDraftService } from './task-draft.service';
import { OpenQuestionService } from './open-question.service';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

class DraftAttachmentDto {
  @IsString()
  @MaxLength(2000)
  url: string;

  @IsString()
  @MaxLength(255)
  name: string;
}

class DraftTaskDto {
  @IsString()
  @MinLength(1)
  @MaxLength(10_000)
  brief: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => DraftAttachmentDto)
  attachments?: DraftAttachmentDto[];
}

/** The same note, plus where the card it files should land. */
class CreateDraftedTaskDto extends DraftTaskDto {
  @IsUUID()
  columnId: string;
}

/**
 * Sits under the kanban path and behind the kanban module: the only thing it
 * produces is the body of a card, and whoever cannot see the board has no use
 * for one.
 */
@Controller('api/projects/:projectId/kanban')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
@RequireModule('kanban')
export class TaskDraftController {
  constructor(
    private readonly taskDraft: TaskDraftService,
    private readonly openQuestions: OpenQuestionService,
  ) {}

  /**
   * Files the card from a note and returns it straight away; the agent writes
   * it in the background, reading the board's cloned repositories.
   *
   * Research takes minutes, so this returns in one round trip and the board
   * is what reports the run — the card is on screen the whole time rather
   * than a dialog nobody can navigate away from.
   *
   * 400 "This board has no repository cloned yet." when the board has no
   * usable clone; nothing is filed, and the dialog offers create-as-is.
   */
  @Post('boards/:boardId/task-draft')
  createDrafted(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Body() dto: CreateDraftedTaskDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.taskDraft.createAndDraft(
      projectId,
      boardId,
      dto.columnId,
      dto.brief,
      dto.attachments ?? [],
      req.user.id,
    );
  }

  /**
   * Settles an open question from what its thread agreed, writing the decision
   * into the card and closing the question.
   *
   * Synchronous, unlike the `@ai` reply on an ordinary comment: whoever pressed
   * resolve is watching for the thread to close, and a run that decides nothing
   * has to leave the question open rather than half-applied.
   */
  @Post('boards/:boardId/tasks/:taskId/comments/:commentId/resolve')
  resolve(
    @Param('projectId') projectId: string,
    @Param('boardId') boardId: string,
    @Param('taskId') taskId: string,
    @Param('commentId') commentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.openQuestions.resolve(
      projectId,
      boardId,
      taskId,
      commentId,
      req.user.id,
    );
  }
}
