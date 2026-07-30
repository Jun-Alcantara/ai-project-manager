import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * All optional: these only populate the approval page so the user can tell
 * which machine is asking. Nothing here is trusted for authorization.
 */
export class StartDeviceAuthDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  hostLabel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  workspacePath?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  clientLabel?: string;
}
