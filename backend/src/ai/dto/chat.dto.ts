import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  IsArray,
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
  @IsNotEmpty()
  @IsString()
  path: string;

  @IsNotEmpty()
  @IsString()
  content: string;
}
