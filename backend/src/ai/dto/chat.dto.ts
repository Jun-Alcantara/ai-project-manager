import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  IsArray,
  IsUUID,
} from 'class-validator';

export class SendMessageDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(10000)
  message: string;
}

export class CreateSessionDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(200)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  agentId?: string;

  /**
   * The board whose cloned repositories the AI reads. Required, and fixed
   * for the life of the session; it must be a board of this project.
   */
  @IsUUID()
  boardId: string;

  /**
   * 'widget' hides the conversation from the chat page's history sidebar.
   * 'slack' is deliberately not accepted here — those rows are only ever
   * created by the Slack ingestion path, never by a browser.
   */
  @IsOptional()
  @IsIn(['web', 'widget'])
  source?: 'web' | 'widget';
}

export class UpdateSessionDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  agentId: string;
}

export class CreateAgentDto {
  @IsNotEmpty()
  @IsString()
  @MaxLength(200)
  name: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(2000)
  description: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(10000)
  systemPromptTemplate: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  model?: string;

  @IsNotEmpty()
  @IsArray()
  @IsString({ each: true })
  toolNames: string[];
}

export class UpdateAgentDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  systemPromptTemplate?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  toolNames?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(200)
  model?: string | null;
}

export class SaveFileDto {
  /** The board whose workspace the file is written into. */
  @IsUUID()
  boardId: string;

  @IsNotEmpty()
  @IsString()
  path: string;

  @IsNotEmpty()
  @IsString()
  content: string;
}
