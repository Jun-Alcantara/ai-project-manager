import {
  Allow,
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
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

/** One op of a partial body save — see `BlockOp` in block-tree.ts. */
export class BlockOpDto {
  @IsIn(['upsert', 'delete'])
  op: 'upsert' | 'delete';

  @IsString()
  @MinLength(1)
  id: string;

  // Null means the top level / first child, so it has to pass validation.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  parentId?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  afterId?: string | null;

  @ValidateIf((o: BlockOpDto) => o.op === 'upsert')
  @IsString()
  @MinLength(1)
  type?: string;

  @IsOptional()
  @IsObject()
  props?: Record<string, unknown>;

  // Inline content is an array, table content an object, and some blocks have
  // none — BlockNote owns the shape, so it is stored as given.
  @Allow()
  content?: unknown;

  // Null for a block being created; required for everything else.
  @ValidateIf(
    (o: BlockOpDto) => o.op === 'delete' || o.expectedVersion !== null,
  )
  @IsInt()
  expectedVersion: number | null;
}

export class SaveBlocksDto {
  @IsArray()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => BlockOpDto)
  ops: BlockOpDto[];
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
