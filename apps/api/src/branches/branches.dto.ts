import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
export class CreateBranchDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z0-9-]{2,10}$/, { message: 'code must be 2-10 characters: letters, digits or hyphen' }) code!: string;
  @trim() @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsUUID() managerUserId?: string;
}
/** `code` is deliberately absent: a branch code is permanent (it prefixes document numbers later). */
export class UpdateBranchDto {
  @IsOptional() @trim() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsEmail() email?: string;
  /** null clears the manager. */
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsUUID() managerUserId?: string | null;
}
export class ListBranchesQuery {
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() isActive?: boolean;
}
