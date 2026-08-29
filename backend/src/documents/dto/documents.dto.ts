import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import type { ShareRole } from '../../entities/document-share.entity';

export class CreateDocumentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title: string;

  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @IsArray()
  contentJson?: unknown[];

  // Null is not allowed on create — a new document starts at the root unless a
  // folder is named, so only a real UUID passes.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  folderId?: string | null;
}

export class UpdateDocumentDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @IsArray()
  contentJson?: unknown[];

  // Null is meaningful — it moves the document back to the root — so it has to
  // pass validation rather than being skipped.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  folderId?: string | null;
}

export class CreateFolderDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;
}

export class UpdateFolderDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;
}

export class ShareDocumentDto {
  @IsUUID()
  userId: string;

  @IsIn(['view', 'edit'])
  role: ShareRole;
}

export class ShareFolderDto {
  @IsUUID()
  userId: string;

  @IsIn(['view', 'edit'])
  role: ShareRole;
}
