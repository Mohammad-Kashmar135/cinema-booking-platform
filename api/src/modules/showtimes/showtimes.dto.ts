import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export class CreateShowtimeDto {
  @ApiProperty() @IsUUID() movieId!: string;
  @ApiProperty() @IsUUID() hallId!: string;
  @ApiProperty() @IsUUID() formatId!: string;
  @ApiProperty({ example: '2026-11-20T19:30:00+03:00' }) @IsDateString() startsAt!: string;
  @ApiPropertyOptional({ description: 'Defaults to the system setting' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(120) cleaningBufferMin?: number;
  @ApiPropertyOptional({ description: 'Minutes before start when booking closes' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(240) bookingCutoffMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) audioLanguage?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) subtitleLanguage?: string;
}

export class UpdateShowtimeDto extends PartialType(CreateShowtimeDto) {
  @ApiPropertyOptional({ description: 'Notify booked customers of the change' }) @IsOptional() @IsBoolean() notifyCustomers?: boolean;
}

export class ShowtimeQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() movieId?: string;
  @ApiPropertyOptional({ description: 'Cinema-local date YYYY-MM-DD' }) @IsOptional() @IsDateString() date?: string;
  @ApiPropertyOptional({ description: 'Number of days from date (default 7)' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(31) days?: number;
}

export class AdminShowtimeQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() movieId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() hallId?: string;
  @ApiPropertyOptional({ enum: ['SCHEDULED', 'CANCELLED', 'COMPLETED'] }) @IsOptional() @IsIn(['SCHEDULED', 'CANCELLED', 'COMPLETED']) status?: 'SCHEDULED' | 'CANCELLED' | 'COMPLETED';
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
}

export class CreateFormatDto {
  @ApiProperty({ example: '3D' }) @Matches(/^[A-Z0-9_]{2,20}$/) code!: string;
  @ApiProperty() @IsString() @Length(1, 60) nameEn!: string;
  @ApiProperty() @IsString() @Length(1, 60) nameAr!: string;
  @ApiProperty({ description: 'Base seat price in SYP' }) @Type(() => Number) @IsInt() @Min(0) @Max(100_000_000) basePrice!: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
export class UpdateFormatDto extends PartialType(CreateFormatDto) {}

export class CreatePriceRuleDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() formatId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() movieId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() showtimeId?: string;
  @ApiPropertyOptional({ description: 'Level (e.g. Balcony) — price applies to all its seats' }) @IsOptional() @IsUUID() levelId?: string;
  @ApiPropertyOptional({ description: 'Row/section — most specific' }) @IsOptional() @IsUUID() sectionId?: string;
  @ApiProperty({ description: 'Seat price in SYP' }) @Type(() => Number) @IsInt() @Min(0) @Max(100_000_000) amount!: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) note?: string;
}
export class UpdatePriceRuleDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000_000) amount?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) note?: string;
}
export class PriceRuleQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() formatId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() movieId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() showtimeId?: string;
}
