import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { PHONE_RULE } from '../auth/auth.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class UpdateProfileDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @ApiPropertyOptional({ enum: ['ar', 'en'] }) @IsOptional() @IsIn(['ar', 'en']) preferredLanguage?: 'ar' | 'en';
  @ApiPropertyOptional({ enum: ['dark', 'light'] }) @IsOptional() @IsIn(['dark', 'light']) preferredTheme?: 'dark' | 'light';
}

export class ChangeEmailDto {
  @ApiProperty() @Transform(trim) @IsEmail() @MaxLength(254) email!: string;
}

export class ChangePhoneDto {
  @ApiProperty() @Transform(trim) @Matches(PHONE_RULE, { message: 'phone must be a valid phone number' }) phone!: string;
}

export class DeleteAccountRequestDto {
  @ApiProperty({ enum: ['EMAIL', 'SMS'] }) @IsIn(['EMAIL', 'SMS']) channel!: 'EMAIL' | 'SMS';
}

export class DeleteAccountConfirmDto {
  @ApiProperty() @Matches(/^\d{6}$/) code!: string;
  @ApiProperty({ enum: ['EMAIL', 'SMS'] }) @IsIn(['EMAIL', 'SMS']) channel!: 'EMAIL' | 'SMS';
  @ApiPropertyOptional({ description: 'Required when the wallet has a positive balance' })
  @IsOptional()
  @IsBoolean()
  acknowledgeWalletForfeit?: boolean;
}

export class CustomerQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ['ACTIVE', 'DISABLED', 'BANNED', 'DELETED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'DISABLED', 'BANNED', 'DELETED'])
  status?: 'ACTIVE' | 'DISABLED' | 'BANNED' | 'DELETED';
}

export class ModerateCustomerDto {
  @ApiProperty({ enum: ['ACTIVE', 'DISABLED', 'BANNED'] })
  @IsIn(['ACTIVE', 'DISABLED', 'BANNED'])
  status!: 'ACTIVE' | 'DISABLED' | 'BANNED';

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
