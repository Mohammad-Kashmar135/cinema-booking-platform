import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MediaType, MovieStatus } from '@prisma/client';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const URL_OPTS = { protocols: ['http', 'https'], require_protocol: true, require_tld: false };

export class CreateMovieDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 200) title!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) titleAr?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) originalTitle?: string;
  @ApiProperty() @IsString() @Length(1, 5000) description!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) descriptionAr?: string;
  @ApiProperty({ minimum: 1, maximum: 600 }) @Type(() => Number) @IsInt() @Min(1) @Max(600) durationMinutes!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) director?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(120, { each: true }) cast?: string[];
  @ApiPropertyOptional({ description: 'External trailer URL (YouTube/Vimeo/CDN)' }) @IsOptional() @IsUrl(URL_OPTS) @MaxLength(1000) trailerUrl?: string;
  @ApiPropertyOptional({ description: 'External poster URL; or upload via /movies/:id/poster' }) @IsOptional() @IsUrl(URL_OPTS) @MaxLength(1000) posterUrl?: string;
  @ApiPropertyOptional({ example: 'PG-13' }) @IsOptional() @IsString() @MaxLength(16) ageRating?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) originalLanguage?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) audioLanguage?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) subtitleLanguages?: string[];
  @ApiPropertyOptional({ example: '2026-11-20' }) @IsOptional() @IsDateString() releaseDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() bookingStartAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() bookingEndAt?: string;
  @ApiPropertyOptional({ enum: MovieStatus }) @IsOptional() @IsEnum(MovieStatus) status?: MovieStatus;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsUUID('all', { each: true }) genreIds?: string[];
}

export class UpdateMovieDto extends PartialType(CreateMovieDto) {}

export class PublishMovieDto {
  @ApiProperty() @IsBoolean() isPublished!: boolean;
  @ApiPropertyOptional({ description: 'Send a "new movie" notification to customers' }) @IsOptional() @IsBoolean() notifyCustomers?: boolean;
}

export class AddMediaUrlDto {
  @ApiProperty({ enum: MediaType }) @IsEnum(MediaType) type!: MediaType;
  @ApiProperty() @IsUrl(URL_OPTS) @MaxLength(1000) url!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) caption?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() sortOrder?: number;
}

export class UploadMediaDto {
  @ApiProperty({ enum: ['IMAGE', 'TRAILER'] }) @IsIn(['IMAGE', 'TRAILER']) type!: 'IMAGE' | 'TRAILER';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) caption?: string;
}

export class MovieQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: MovieStatus }) @IsOptional() @IsEnum(MovieStatus) status?: MovieStatus;
  @ApiPropertyOptional() @IsOptional() @IsUUID() genreId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) language?: string;
  @ApiPropertyOptional({ description: 'Only movies with showtimes on this date (YYYY-MM-DD)' }) @IsOptional() @IsDateString() date?: string;
  @ApiPropertyOptional({ enum: ['title', 'releaseDate', 'createdAt'] }) @IsOptional() @IsIn(['title', 'releaseDate', 'createdAt']) sort?: 'title' | 'releaseDate' | 'createdAt';
}

export class AdminMovieQueryDto extends MovieQueryDto {
  @ApiPropertyOptional() @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() published?: boolean;
}
