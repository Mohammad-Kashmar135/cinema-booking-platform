import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PERMISSIONS } from '../../common/constants/rbac';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import type { AuthUser } from '../../common/types/auth-user';
import {
  ChangeEmailDto,
  ChangePhoneDto,
  CustomerQueryDto,
  DeleteAccountConfirmDto,
  DeleteAccountRequestDto,
  ModerateCustomerDto,
  UpdateProfileDto,
} from './users.dto';
import { UsersService } from './users.service';

const OTP_STRICT = { default: { limit: Number(process.env.THROTTLE_OTP_LIMIT ?? 5), ttl: 60_000 } };

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Patch('me')
  @ApiOperation({ summary: 'Update name and language preference' })
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.users.updateProfile(user, dto);
  }

  @Throttle(OTP_STRICT)
  @Post('me/email')
  @HttpCode(200)
  changeEmail(@CurrentUser() user: AuthUser, @Body() dto: ChangeEmailDto) {
    return this.users.changeEmail(user, dto.email);
  }

  @Throttle(OTP_STRICT)
  @Post('me/phone')
  @HttpCode(200)
  changePhone(@CurrentUser() user: AuthUser, @Body() dto: ChangePhoneDto) {
    return this.users.changePhone(user, dto.phone);
  }

  @Post('me/avatar')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  avatar(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File) {
    return this.users.setAvatar(user, file);
  }

  @Delete('me/avatar')
  removeAvatar(@CurrentUser() user: AuthUser) {
    return this.users.removeAvatar(user);
  }

  @Throttle(OTP_STRICT)
  @Post('me/delete/request')
  @HttpCode(200)
  @ApiOperation({ summary: 'Request an OTP to confirm account deletion' })
  requestDeletion(@CurrentUser() user: AuthUser, @Body() dto: DeleteAccountRequestDto) {
    return this.users.requestDeletion(user, dto.channel);
  }

  @Throttle(OTP_STRICT)
  @Post('me/delete/confirm')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirm deletion with the OTP — anonymises personal data, keeps financial records' })
  confirmDeletion(@CurrentUser() user: AuthUser, @Body() dto: DeleteAccountConfirmDto) {
    return this.users.confirmDeletion(user, dto);
  }

  // ───────── Admin: customer management ─────────

  @RequirePermissions(PERMISSIONS.CUSTOMERS_VIEW)
  @Get()
  @ApiOperation({ summary: 'Search customers' })
  list(@Query() q: CustomerQueryDto) {
    return this.users.listCustomers(q);
  }

  @RequirePermissions(PERMISSIONS.CUSTOMERS_VIEW)
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.users.getCustomer(id);
  }

  @RequirePermissions(PERMISSIONS.CUSTOMERS_MANAGE)
  @Patch(':id/status')
  @ApiOperation({ summary: 'Enable, disable or ban a customer (reason recorded)' })
  moderate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ModerateCustomerDto) {
    return this.users.moderate(id, dto);
  }
}
