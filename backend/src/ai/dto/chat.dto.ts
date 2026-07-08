import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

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
}

export class SaveFileDto {
  @IsNotEmpty()
  @IsString()
  path: string;

  @IsNotEmpty()
  @IsString()
  content: string;
}
