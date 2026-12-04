import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { GARMENT_CODES } from '../measurements/catalog';

export class UploadDesignDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @IsString() @MinLength(2) @MaxLength(100) title!: string;
  @IsOptional() @IsIn(GARMENT_CODES) garmentType?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}
