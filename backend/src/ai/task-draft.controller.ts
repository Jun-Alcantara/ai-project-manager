import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';
import { TaskDraftService } from './task-draft.service';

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

/**
 * Sits under the kanban path and behind the kanban module: the only thing it
 * produces is the body of a card, and whoever cannot see the board has no use
 * for one.
 */
@Controller('api/projects/:projectId/kanban')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
@RequireModule('kanban')
export class TaskDraftController {
  constructor(private readonly taskDraft: TaskDraftService) {}

  /**
   * Writes a title, description and acceptance criteria from a rough note.
   * Creates nothing — the caller decides whether to keep the draft.
   */
  @Post('task-draft')
  draft(@Param('projectId') projectId: string, @Body() dto: DraftTaskDto) {
    return this.taskDraft.draft(projectId, dto.brief, dto.attachments ?? []);
  }
}
