import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';
import { GARMENT_CODES } from './catalog';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
export class MeasurementValueDto {
  @IsOptional() @IsString() @Matches(/^[a-z][a-z0-9_]{0,39}$/) key?: string;
  @IsOptional() @trim() @IsString() @MaxLength(40) label?: string;
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }) value!: number;
}
class ValuesBase {
  @IsIn(['INCH', 'CM']) unit!: 'INCH' | 'CM';
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => MeasurementValueDto) values!: MeasurementValueDto[];
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}
export class CreateProfileDto extends ValuesBase {
  @IsIn(GARMENT_CODES) garmentType!: string;
  @trim() @IsString() @MinLength(2) @MaxLength(60) name!: string;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}
export class NewVersionDto extends ValuesBase {
  /** The version number the client based its edit on; protects against overwriting someone else's newer revision. */
  @IsInt() @Min(1) baseVersion!: number;
}
export class UpdateProfileDto {
  @IsOptional() @trim() @IsString() @MinLength(2) @MaxLength(60) name?: string;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
export class UnitQuery { @IsOptional() @IsIn(['INCH', 'CM']) unit?: 'INCH' | 'CM'; }
export class PrintQuery extends UnitQuery { @IsOptional() @Type(() => Number) @IsInt() @Min(1) version?: number; }
export class ProfilesQuery extends UnitQuery {
  @IsOptional() @IsIn(GARMENT_CODES) garmentType?: string;
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() includeInactive?: boolean;
}
export class TemplatesQuery { @IsOptional() @IsIn(GARMENT_CODES) garmentType?: string; }
export class CreateTemplateDto {
  @IsIn(GARMENT_CODES) garmentType!: string;
  @trim() @IsString() @MinLength(2) @MaxLength(80) name!: string;
  @IsArray() @ArrayMaxSize(40) fields!: unknown[];
}
export class VersionsQuery { @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number; }
