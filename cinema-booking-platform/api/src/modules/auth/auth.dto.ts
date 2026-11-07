import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,128}$/;
export const PASSWORD_MESSAGE = 'Password must be 8-128 characters and contain letters and digits';
export const PHONE_RULE = /^\+?[0-9٠-٩\s-]{8,20}$/;

export class RegisterDto {
  @ApiProperty({ example: 'Lina Haddad' })
  @Transform(trim)
  @IsString()
  @Length(2, 120)
  name!: string;

  @ApiPropertyOptional({ example: 'lina@example.com' })
  @IsOptional()
  @Transform(trim)
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ example: '+963944000111' })
  @IsOptional()
  @Transform(trim)
  @Matches(PHONE_RULE, { message: 'phone must be a valid phone number' })
  phone?: string;

  @ApiProperty({ example: 'Secret123' })
  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password!: string;

  @ApiPropertyOptional({ enum: ['ar', 'en'] })
  @IsOptional()
  @IsIn(['ar', 'en'])
  preferredLanguage?: 'ar' | 'en';
}

export class LoginDto {
  @ApiProperty({ description: 'Email address or phone number' })
  @Transform(trim)
  @IsString()
  @Length(3, 254)
  identifier!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}

export class OtpRequestDto {
  @ApiProperty({ description: 'Email address or phone number' })
  @Transform(trim)
  @IsString()
  @Length(3, 254)
  identifier!: string;

  @ApiProperty({ enum: ['LOGIN', 'RESET_PASSWORD'] })
  @IsIn(['LOGIN', 'RESET_PASSWORD'])
  purpose!: 'LOGIN' | 'RESET_PASSWORD';

  @ApiPropertyOptional({ enum: ['ar', 'en'] })
  @IsOptional()
  @IsIn(['ar', 'en'])
  lang?: 'ar' | 'en';
}

export class OtpLoginDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Length(3, 254)
  identifier!: string;

  @ApiProperty({ example: '123456' })
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code!: string;
}

export class ResetPasswordDto extends OtpLoginDto {
  @ApiProperty()
  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  newPassword!: string;
}

export class VerifyRequestDto {
  @ApiProperty({ enum: ['EMAIL', 'SMS'] })
  @IsEnum({ EMAIL: 'EMAIL', SMS: 'SMS' })
  channel!: 'EMAIL' | 'SMS';
}

export class VerifyConfirmDto extends VerifyRequestDto {
  @ApiProperty({ example: '123456' })
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code!: string;
}

export class GoogleLoginDto {
  @ApiProperty({ description: 'Google Identity Services ID token (credential)' })
  @IsString()
  @Length(20, 4096)
  idToken!: string;
}

export class RefreshDto {
  @ApiPropertyOptional({ description: 'Refresh token (non-browser clients); browsers use the httpOnly cookie' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  refreshToken?: string;
}

export class ChangePasswordDto {
  @ApiPropertyOptional({ description: 'Required when the account already has a password' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  currentPassword?: string;

  @ApiProperty()
  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  newPassword!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  logoutOtherSessions?: boolean;
}
