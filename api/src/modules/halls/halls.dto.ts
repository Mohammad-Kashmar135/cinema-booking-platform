import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class SectionSpecDto {
  @ApiProperty({ example: 'A' }) @Matches(/^[A-Z0-9]{1,6}$/) code!: string;
  @ApiProperty() @IsString() @Length(1, 60) nameEn!: string;
  @ApiProperty() @IsString() @Length(1, 60) nameAr!: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) @Max(200) seatCount!: number;
  @ApiProperty({ enum: ['ROW', 'SECTION'] }) @IsIn(['ROW', 'SECTION']) labelStyle!: 'ROW' | 'SECTION';
}

export class LevelSpecDto {
  @ApiProperty({ example: 'GROUND' }) @Matches(/^[A-Z_]{2,20}$/) code!: string;
  @ApiProperty() @IsString() @Length(1, 60) nameEn!: string;
  @ApiProperty() @IsString() @Length(1, 60) nameAr!: string;
  @ApiProperty({ type: [SectionSpecDto] }) @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => SectionSpecDto) sections!: SectionSpecDto[];
}

export class CreateHallDto {
  @ApiProperty({ example: 'HALL-2' }) @Matches(/^[A-Z0-9-]{2,40}$/) code!: string;
  @ApiProperty() @IsString() @Length(1, 80) nameEn!: string;
  @ApiProperty() @IsString() @Length(1, 80) nameAr!: string;
  @ApiProperty({ type: [LevelSpecDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5) @ValidateNested({ each: true }) @Type(() => LevelSpecDto) levels!: LevelSpecDto[];
}

export class UpdateHallDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 80) nameEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 80) nameAr?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class SeatActiveDto {
  @ApiProperty() @IsBoolean() isActive!: boolean;
}

export class BlockSeatsDto {
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(300) @ArrayUnique() @IsUUID('all', { each: true }) seatIds!: string[];
  @ApiPropertyOptional({ description: 'Block only for this showtime' }) @IsOptional() @IsUUID() showtimeId?: string;
  @ApiPropertyOptional({ description: 'Must be true to block across all showtimes' }) @IsOptional() @IsBoolean() allShowtimes?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) reason?: string;
}
