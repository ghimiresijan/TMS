import { Transform, Type } from 'class-transformer';
import {
  IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, NotEquals, ValidateIf, ValidateNested,
} from 'class-validator';

export const GENDERS = ['MALE', 'FEMALE', 'OTHER'] as const;
const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class AddressDto {
  @IsOptional() @trim() @IsString() @MaxLength(40) label?: string;
  @trim() @IsString() @MinLength(2) @MaxLength(200) line1!: string;
  @IsOptional() @trim() @IsString() @MaxLength(80) city?: string;
  @IsOptional() @trim() @IsString() @MaxLength(80) district?: string;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}
export class UpdateAddressDto {
  @IsOptional() @trim() @IsString() @MaxLength(40) label?: string;
  @IsOptional() @trim() @IsString() @MinLength(2) @MaxLength(200) line1?: string;
  @IsOptional() @trim() @IsString() @MaxLength(80) city?: string;
  @IsOptional() @trim() @IsString() @MaxLength(80) district?: string;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}
export class CreateCustomerDto {
  @trim() @IsString() @MinLength(2) @MaxLength(120) fullName!: string;
  @IsString() @MaxLength(25) mobile!: string;
  @IsOptional() @IsString() @MaxLength(25) whatsapp?: string;
  @IsIn(GENDERS as unknown as string[]) gender!: (typeof GENDERS)[number];
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @ValidateNested() @Type(() => AddressDto) address?: AddressDto;
}
export class UpdateCustomerDto {
  @IsOptional() @trim() @IsString() @MinLength(2) @MaxLength(120) fullName?: string;
  @IsOptional() @IsString() @MaxLength(25) mobile?: string;
  /** null clears the value. */
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(25) whatsapp?: string | null;
  @IsOptional() @IsIn(GENDERS as unknown as string[]) gender?: (typeof GENDERS)[number];
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(2000) notes?: string | null;
}
export class ListCustomersQuery {
  @IsOptional() @trim() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(GENDERS as unknown as string[]) gender?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() isActive?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset?: number;
}
export class LoyaltyAdjustDto {
  @Type(() => Number) @IsInt() @Min(-100000) @Max(100000) @NotEquals(0) points!: number;
  @trim() @IsString() @MinLength(3) @MaxLength(200) reason!: string;
  @IsOptional() @IsString() @MaxLength(60) reference?: string;
}
