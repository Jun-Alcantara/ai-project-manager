import {
  ArrayMaxSize,
  ArrayUnique,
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
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

/**
 * One thing a drafted spec was unsure about. Raised on the new card as its own
 * comment thread rather than written into a body, so it can be argued in one
 * place and resolved there.
 */
export class OpenQuestionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  question: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  blocks?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  recommendation?: string;
}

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

/**
 * `#rrggbb`, lower or upper case. Three-digit shorthand is rejected rather
 * than expanded: the service stores exactly what it is given, and one spelling
 * is what lets two tags of the same colour compare equal.
 */
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export class CreateTagDto {
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name: string;

  @Matches(HEX_COLOR, {
    message: 'color must be a hex colour in #rrggbb format',
  })
  color: string;
}

export class UpdateTagDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name?: string;

  @IsOptional()
  @Matches(HEX_COLOR, {
    message: 'color must be a hex colour in #rrggbb format',
  })
  color?: string;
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

  // Tags defined on this board. Omitting leaves the card untagged; the rules
  // match assigneeUserIds — a whole list, with the empty one meaning "none".
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  tagIds?: string[];

  @IsOptional()
  @IsNumber()
  position?: number;

  // Posted as comment threads in the same call that creates the task, so the
  // card never exists for a moment without the questions it was filed with.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => OpenQuestionDto)
  openQuestions?: OpenQuestionDto[];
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

  // Omitting the field leaves the tags alone; an empty array clears them.
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  tagIds?: string[];
}

export class MoveTaskDto {
  @IsUUID()
  columnId: string;

  @IsNumber()
  position: number;
}

/**
 * Moving a card to a different board.
 *
 * Its own DTO rather than two more optional fields on `MoveTaskDto`: that one
 * is the drag hot path, and keeping it at exactly two fields is what makes the
 * global `whitelist: true` pipe (main.ts) strip a stray `boardId` off a drag
 * instead of honouring it. A transfer is a different verb with a different
 * route, and it should have to say so.
 *
 * No `position`: the server always appends to the bottom of the destination
 * column. A rank computed against one board's column means nothing in another.
 */
export class TransferTaskDto {
  @IsUUID()
  toBoardId: string;

  @IsUUID()
  toColumnId: string;

  /**
   * What happens to the card's tags. Tags are board-scoped, so none of them can
   * travel as-is. `match` (the default) re-applies the destination board's own
   * tags wherever a name matches and drops the rest; `drop` clears them all.
   * Nothing is created on the destination board either way — that would quietly
   * pollute another board's vocabulary.
   */
  @IsOptional()
  @IsIn(['match', 'drop'])
  tagMode?: 'match' | 'drop';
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

/** How many repositories one board may link. Generous; it only stops abuse. */
export const MAX_BOARD_REPOSITORIES = 20;

/**
 * The board's whole repository set, in display order. Replaces what is there;
 * an empty array unlinks everything.
 */
export class SetBoardRepositoriesDto {
  @IsArray()
  @ArrayMaxSize(MAX_BOARD_REPOSITORIES)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  repositoryIds: string[];
}
