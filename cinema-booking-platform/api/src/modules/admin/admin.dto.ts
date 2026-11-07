import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { PASSWORD_MESSAGE, PASSWORD_RULE, PHONE_RULE } from '../auth/auth.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export const STAFF_ASSIGNABLE_ROLES = ['ADMIN', 'STAFF_SCANNER', 'STAFF_CLERK'] as const;
export type StaffAssignableRole = (typeof STAFF_ASSIGNABLE_ROLES)[number];

export class CreateStaffDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(2, 120) name!: string;
  @ApiProperty() @Transform(trim) @IsEmail() @MaxLength(254) email!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @Matches(PHONE_RULE) phone?: string;
  @ApiProperty() @IsString() @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) password!: string;

  @ApiProperty({ enum: STAFF_ASSIGNABLE_ROLES, isArray: true, description: 'Scanner and Clerk may be combined' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(STAFF_ASSIGNABLE_ROLES, { each: true })
  roles!: StaffAssignableRole[];

  @ApiPropertyOptional({ type: [String], description: 'Granular permissions (used for Admin users)' })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  permissions?: string[];
}

export class UpdateStaffDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsEmail() @MaxLength(254) email?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @Matches(PHONE_RULE) phone?: string;

  @ApiPropertyOptional({ enum: STAFF_ASSIGNABLE_ROLES, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(STAFF_ASSIGNABLE_ROLES, { each: true })
  roles?: StaffAssignableRole[];

  @ApiPropertyOptional({ enum: ['ACTIVE', 'DISABLED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'DISABLED'])
  status?: 'ACTIVE' | 'DISABLED';
}

export class SetStaffPasswordDto {
  @ApiProperty() @IsString() @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) password!: string;
}

export class SetStaffPermissionsDto {
  @ApiProperty({ type: [String] }) @IsArray() @ArrayUnique() @IsString({ each: true }) permissions!: string[];
}
