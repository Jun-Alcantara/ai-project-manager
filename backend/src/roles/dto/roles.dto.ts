import { ArrayUnique, IsArray, IsString, IsUUID } from 'class-validator';

export class UpdateRolePermissionsDto {
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  permissions: string[];
}

export class AssignRoleDto {
  @IsUUID()
  roleId: string;
}
