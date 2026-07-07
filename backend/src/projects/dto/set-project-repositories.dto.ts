import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsUUID,
  ValidateNested,
} from 'class-validator';

export class ProjectRepositoryItemDto {
  @IsIn(['single', 'frontend', 'backend'])
  role: 'single' | 'frontend' | 'backend';

  @IsUUID()
  repositoryId: string;
}

export class SetProjectRepositoriesDto {
  @IsIn(['single', 'dual'])
  mode: 'single' | 'dual';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2)
  @ValidateNested({ each: true })
  @Type(() => ProjectRepositoryItemDto)
  repositories: ProjectRepositoryItemDto[];
}
