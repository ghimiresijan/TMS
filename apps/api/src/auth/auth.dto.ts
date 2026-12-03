import { Transform } from 'class-transformer';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

const lower = () => Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value));
export class LoginDto { @lower() @IsEmail() email!: string; @IsString() @MaxLength(128) password!: string; }
export class RefreshDto { @IsString() @MinLength(10) @MaxLength(200) refreshToken!: string; }
export class ForgotDto { @lower() @IsEmail() email!: string; }
export class ResetDto {
  @IsString() @MinLength(10) @MaxLength(200) token!: string;
  @IsString() @MaxLength(128) newPassword!: string;
}
export class ChangePasswordDto {
  @IsString() @MaxLength(128) currentPassword!: string;
  @IsString() @MaxLength(128) newPassword!: string;
}
