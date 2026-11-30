import { Body, Controller, Get, Module, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsString, Length, Max, Min, NotEquals } from 'class-validator';
import { PERMISSIONS } from '../../common/constants/rbac';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import type { AuthUser } from '../../common/types/auth-user';
import { WalletService } from './wallet.service';

class AdjustWalletDto {
  @ApiProperty({ description: 'Positive to credit, negative to debit (SYP)' })
  @Type(() => Number)
  @IsInt()
  @NotEquals(0)
  @Min(-100_000_000)
  @Max(100_000_000)
  amount!: number;

  @ApiProperty() @IsString() @Length(3, 500) reason!: string;
}

@ApiTags('wallet')
@ApiBearerAuth()
@Controller('wallet')
class WalletController {
  constructor(private readonly wallet: WalletService) {}

  @Get()
  @ApiOperation({ summary: 'My wallet balance and ledger' })
  mine(@CurrentUser() user: AuthUser, @Query() q: PaginationQueryDto) {
    return this.wallet.summary(user.id, q);
  }

  @RequirePermissions(PERMISSIONS.WALLET_MANAGE)
  @Get('users/:userId')
  ofUser(@Param('userId', ParseUUIDPipe) userId: string, @Query() q: PaginationQueryDto) {
    return this.wallet.summary(userId, q);
  }

  @RequirePermissions(PERMISSIONS.WALLET_MANAGE)
  @Post('users/:userId/adjust')
  @ApiOperation({ summary: 'Manual credit/debit with mandatory reason (audited)' })
  adjust(@Param('userId', ParseUUIDPipe) userId: string, @Body() dto: AdjustWalletDto, @CurrentUser() user: AuthUser) {
    return this.wallet.adjust(userId, dto.amount, dto.reason, user.id);
  }
}

@Module({ controllers: [WalletController], providers: [WalletService], exports: [WalletService] })
export class WalletModule {}
