import {
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { EPIC_COLORS, type EpicColor } from '../../entities';

export class CreateBoardDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class UpdateBoardDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class CreateColumnDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @IsOptional()
  @IsNumber()
  position?: number;
}

export class UpdateColumnDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsNumber()
  position?: number;
}

export class CreateEpicDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  // Omitted means the default, which is deliberately the neutral one: an epic
  // an agent created without saying anything still renders.
  @IsOptional()
  @IsIn(EPIC_COLORS)
  color?: EpicColor;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class UpdateEpicDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsIn(EPIC_COLORS)
  color?: EpicColor;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class CreateTaskDto {
  @IsUUID()
  columnId: string;

  @IsOptional()
  @IsUUID()
  parentTaskId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  descriptionJson?: unknown[];

  @IsOptional()
  @IsString()
  technicalNotes?: string;

  @IsOptional()
  @IsArray()
  technicalNotesJson?: unknown[];

  // Null clears the branch.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(200)
  branch?: string | null;

  // Null is meaningful — it unassigns — so it has to pass validation.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  assigneeUserId?: string | null;

  // Calendar day, YYYY-MM-DD. Null clears the deadline.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'dueDate must be a calendar date in YYYY-MM-DD format',
  })
  dueDate?: string | null;

  // Any task in the same project, on any board. Null clears the dependency.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  blockedByTaskId?: string | null;

  // Any epic in the same project — an epic gathers work across boards. Null
  // takes the task out of its epic.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  epicId?: string | null;

  @IsOptional()
  @IsNumber()
  position?: number;
}

export class UpdateTaskDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  descriptionJson?: unknown[];

  @IsOptional()
  @IsString()
  technicalNotes?: string;

  @IsOptional()
  @IsArray()
  technicalNotesJson?: unknown[];

  // Null clears the branch.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(200)
  branch?: string | null;

  // Null is meaningful — it unassigns — so it has to pass validation.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  assigneeUserId?: string | null;

  // Calendar day, YYYY-MM-DD. Null clears the deadline.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'dueDate must be a calendar date in YYYY-MM-DD format',
  })
  dueDate?: string | null;

  // Any task in the same project, on any board. Null clears the dependency.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  blockedByTaskId?: string | null;

  // Any epic in the same project — an epic gathers work across boards. Null
  // takes the task out of its epic.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  epicId?: string | null;
}

export class MoveTaskDto {
  @IsUUID()
  columnId: string;

  @IsNumber()
  position: number;
}

export class CreateTaskCommentDto {
  /** Markdown. Stays the canonical body — everything downstream reads this. */
  @IsString()
  @MinLength(1)
  content: string;

  /**
   * The BlockNote block tree the markdown was rendered from. Optional: an
   * agent posting over MCP has markdown and nothing else, and a plain-text
   * comment does not need one either.
   */
  @IsOptional()
  @IsArray()
  contentJson?: unknown[];
}

export class UpdateTaskCommentDto {
  @IsString()
  @MinLength(1)
  content: string;

  @IsOptional()
  @IsArray()
  contentJson?: unknown[];
}
