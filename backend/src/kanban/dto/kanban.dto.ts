import {
  ArrayUnique,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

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

  @IsOptional()
  @IsString()
  acceptanceCriteria?: string;

  @IsOptional()
  @IsArray()
  acceptanceCriteriaJson?: unknown[];

  // Null clears the branch.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(200)
  branch?: string | null;

  // Omitting the field leaves the assignees alone; an empty array clears them.
  // That replaces the old `null` sentinel — with a list, "none" has an obvious
  // spelling of its own and does not need one.
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  assigneeUserIds?: string[];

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

  @IsOptional()
  @IsString()
  acceptanceCriteria?: string;

  @IsOptional()
  @IsArray()
  acceptanceCriteriaJson?: unknown[];

  // Null clears the branch.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(200)
  branch?: string | null;

  // Omitting the field leaves the assignees alone; an empty array clears them.
  // That replaces the old `null` sentinel — with a list, "none" has an obvious
  // spelling of its own and does not need one.
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  assigneeUserIds?: string[];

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

  /**
   * The comment this one answers. Absent means it opens a thread.
   *
   * Only a top-level comment can be answered today — the service rejects a
   * reply to a reply — but the column behind this is a plain adjacency list,
   * so the restriction is a rule rather than a shape.
   */
  @IsOptional()
  @IsUUID()
  parentCommentId?: string;
}

export class UpdateTaskCommentDto {
  @IsString()
  @MinLength(1)
  content: string;

  @IsOptional()
  @IsArray()
  contentJson?: unknown[];
}
