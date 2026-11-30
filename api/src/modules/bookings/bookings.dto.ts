import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { BookingSource, BookingStatus, RefundDestination } from '@prisma/client';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { PHONE_RULE } from '../auth/auth.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);

export class SeatSelectionDto {
  @ApiProperty() @IsUUID() showtimeId!: string;

  @ApiProperty({ type: [String], description: 'Seats may span Ground Floor and Balcony' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  seatIds!: string[];

  @ApiPropertyOptional({ example: 'WELCOME20' })
  @IsOptional()
  @Transform(upper)
  @Matches(/^[A-Z0-9_-]{3,40}$/, { message: 'promoCode is invalid' })
  promoCode?: string;
}

export class BestSeatsQueryDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) count!: number;
  @ApiPropertyOptional({ enum: ['GROUND', 'BALCONY'] }) @IsOptional() @IsString() @MaxLength(20) level?: string;
}

export class CheckoutDto {
  @ApiProperty({ enum: ['SHAM_CASH'], description: 'Pay online with Sham Cash. Reserving to pay at the cinema is a staff-only action at the box office.' })
  @IsIn(['SHAM_CASH'])
  method!: 'SHAM_CASH';
}

export class ConfirmCashDto {
  @ApiProperty({ enum: ['CASH', 'SHAM_CASH'] }) @IsIn(['CASH', 'SHAM_CASH']) paymentMethod!: 'CASH' | 'SHAM_CASH';
  @ApiPropertyOptional({ description: 'Sham Cash transaction reference' }) @IsOptional() @IsString() @MaxLength(120) externalRef?: string;
}

export class BoxOfficeBookingDto extends SeatSelectionDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(2, 120) customerName!: string;
  @ApiProperty() @Transform(trim) @Matches(PHONE_RULE, { message: 'customerPhone must be a valid phone number' }) customerPhone!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsEmail() customerEmail?: string;
  @ApiProperty({ enum: ['CASH', 'SHAM_CASH', 'PAY_AT_CINEMA'], description: 'Cash or Sham Cash sells and issues tickets immediately; PAY_AT_CINEMA holds the seats for the customer to pay minutes later (staff-only reservation)' })
  @IsIn(['CASH', 'SHAM_CASH', 'PAY_AT_CINEMA'])
  paymentMethod!: 'CASH' | 'SHAM_CASH' | 'PAY_AT_CINEMA';
  @ApiPropertyOptional({ description: 'Sham Cash transaction reference' }) @IsOptional() @IsString() @MaxLength(120) externalRef?: string;
}

export class CancelBookingDto {
  @ApiProperty() @IsString() @Length(3, 500) reason!: string;

  @ApiProperty({ enum: [...Object.values(RefundDestination), 'NONE'] })
  @IsIn([...Object.values(RefundDestination), 'NONE'])
  refundDestination!: RefundDestination | 'NONE';

  @ApiPropertyOptional({ description: 'Defaults to the full refundable amount' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  refundAmount?: number;
}

export class CancelShowtimeDto {
  @ApiProperty() @IsString() @Length(3, 500) reason!: string;
  @ApiProperty({ enum: ['REFUND', 'WALLET_CREDIT'], description: 'Full refund to original method, or credit to the customer wallet' })
  @IsIn(['REFUND', 'WALLET_CREDIT'])
  resolution!: 'REFUND' | 'WALLET_CREDIT';
}

export class CorrectBookingDto {
  @ApiProperty() @IsString() @Length(3, 500) reason!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(2, 120) customerName?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @Matches(PHONE_RULE) customerPhone?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsEmail() customerEmail?: string;
}

export class MoveSeatDto {
  @ApiProperty() @IsUUID() bookingSeatId!: string;
  @ApiProperty() @IsUUID() toSeatId!: string;
  @ApiProperty() @IsString() @Length(3, 500) reason!: string;
}

export class BookingQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: BookingStatus }) @IsOptional() @IsEnum(BookingStatus) status?: BookingStatus;
  @ApiPropertyOptional({ enum: BookingSource }) @IsOptional() @IsEnum(BookingSource) source?: BookingSource;
  @ApiPropertyOptional() @IsOptional() @IsUUID() showtimeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
}
