import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { ProjectMemberRole } from '../../entities/project-member.entity';

export class CreateInviteDto {
  @IsOptional()
  @IsIn(['member', 'owner'])
  role?: ProjectMemberRole;

  /** Access role for people who register through the link. Omit for Developer. */
  @IsOptional()
  @IsUUID()
  accessRoleId?: string;

  /** Free-text reminder of who the link was sent to. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  note?: string;

  /** When set, only this email address may accept the invite. */
  @IsOptional()
  @IsEmail()
  email?: string;

  /** Number of times the link can be used. Omit for unlimited. */
  @IsOptional()
  @IsInt()
  @Min(1)
  maxUses?: number;

  /** Link lifetime in days. Omit for no expiry. */
  @IsOptional()
  @IsInt()
  @Min(1)
  expiresInDays?: number;
}

export class UpdateMemberRoleDto {
  @IsIn(['member', 'owner'])
  role: ProjectMemberRole;
}

export class AcceptInviteDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(2)
  @MaxLength(50)
  firstName: string;

  @IsString()
  @MinLength(2)
  @MaxLength(50)
  lastName: string;

  @IsString()
  @MinLength(8)
  password: string;
}
