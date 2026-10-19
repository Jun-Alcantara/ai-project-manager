import { IsBoolean, IsEmail, IsOptional, IsString } from 'class-validator';

export class LoginDto {
  @IsEmail()
  email: string;

  @IsString()
  password: string;

  /** "Keep me logged in": a 30-day session instead of the usual 8 days. */
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;
}
