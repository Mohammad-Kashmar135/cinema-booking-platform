import { Body, Controller, Delete, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags, PartialType } from '@nestjs/swagger';
import { BannerZone, Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUrl, IsUUID, Length, MaxLength, Min, ValidateNested } from 'class-validator';
import { PERMISSIONS } from '../../common/constants/rbac';
import { Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { StorageService } from '../../infrastructure/storage/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';

const URL_OPTS = { protocols: ['http', 'https'], require_protocol: true, require_tld: false };

class CreateBannerDto {
  @ApiProperty() @IsString() @Length(1, 160) titleEn!: string;
  @ApiProperty() @IsString() @Length(1, 160) titleAr!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) descriptionEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) descriptionAr?: string;
  @ApiPropertyOptional({ description: 'External image URL; or upload via /homepage/banners/:id/image' }) @IsOptional() @IsUrl(URL_OPTS) imageUrl?: string;
  @ApiPropertyOptional({ enum: BannerZone }) @IsOptional() @IsEnum(BannerZone) zone?: BannerZone;
  @ApiPropertyOptional() @IsOptional() @IsDateString() startsAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() endsAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ description: 'Deep link to a movie' }) @IsOptional() @IsUUID() movieId?: string;
  @ApiPropertyOptional({ description: 'Deep link to a showtime' }) @IsOptional() @IsUUID() showtimeId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) sortOrder?: number;
}
class UpdateBannerDto extends PartialType(CreateBannerDto) {}
class OrderItemDto {
  @ApiProperty() @IsUUID() id!: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(0) sortOrder!: number;
}
class ReorderDto {
  @ApiProperty({ type: [OrderItemDto] }) @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => OrderItemDto) items!: OrderItemDto[];
}

@Injectable()
export class HomepageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  private activeBannerWhere(now: Date): Prisma.BannerWhereInput {
    return {
      isActive: true,
      AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gte: now } }] }],
    };
  }

  async homepage() {
    const now = new Date();
    const movieSelect = { id: true, title: true, titleAr: true, posterUrl: true, durationMinutes: true, ageRating: true, status: true, releaseDate: true, trailerUrl: true, genres: { include: { genre: true } } } as const;
    const [banners, currentlyShowing, upcoming, top] = await Promise.all([
      this.prisma.banner.findMany({ where: this.activeBannerWhere(now), orderBy: [{ zone: 'asc' }, { sortOrder: 'asc' }] }),
      this.prisma.movie.findMany({
        where: { isPublished: true, status: 'AVAILABLE', showtimes: { some: { status: 'SCHEDULED', startsAt: { gt: now } } } },
        orderBy: { releaseDate: 'desc' },
        take: 20,
        select: movieSelect,
      }),
      this.prisma.movie.findMany({ where: { isPublished: true, status: 'COMING_SOON' }, orderBy: { releaseDate: 'asc' }, take: 20, select: movieSelect }),
      this.prisma.$queryRaw<{ movieId: string; sold: bigint }[]>`
        SELECT s."movieId", COUNT(*)::bigint AS sold
        FROM booking_seats bs JOIN showtimes s ON s.id = bs."showtimeId"
        WHERE bs.status = 'SOLD' AND s."startsAt" > now() - interval '60 days'
        GROUP BY s."movieId" ORDER BY sold DESC LIMIT 10`,
    ]);
    const topMovies = top.length
      ? await this.prisma.movie.findMany({ where: { id: { in: top.map((t) => t.movieId) }, isPublished: true }, select: movieSelect })
      : [];
    const mostWatched = top
      .map((t) => ({ ...topMovies.find((m) => m.id === t.movieId), ticketsSold: Number(t.sold) }))
      .filter((m) => m.id);
    const byZone = (zone: BannerZone) => banners.filter((b) => b.zone === zone);
    return {
      hero: byZone('HERO'),
      banners: { top: byZone('HOME_TOP'), middle: byZone('HOME_MIDDLE'), bottom: byZone('HOME_BOTTOM') },
      currentlyShowing,
      upcoming,
      mostWatched,
    };
  }

  list() {
    return this.prisma.banner.findMany({ orderBy: [{ zone: 'asc' }, { sortOrder: 'asc' }], include: { movie: { select: { title: true } } } });
  }

  async create(dto: CreateBannerDto) {
    return this.prisma.tx(async (tx) => {
      const b = await tx.banner.create({
        data: { ...dto, imageUrl: dto.imageUrl ?? '', startsAt: dto.startsAt ? new Date(dto.startsAt) : null, endsAt: dto.endsAt ? new Date(dto.endsAt) : null },
      });
      await this.audit.record({ action: 'banner.create', entity: 'Banner', entityId: b.id, newValues: b }, tx);
      return b;
    });
  }

  async update(id: string, dto: UpdateBannerDto) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.banner.findUnique({ where: { id } });
      if (!before) throw AppError.notFound('BANNER_NOT_FOUND', 'Banner not found');
      const b = await tx.banner.update({
        where: { id },
        data: {
          ...dto,
          startsAt: dto.startsAt === undefined ? undefined : dto.startsAt ? new Date(dto.startsAt) : null,
          endsAt: dto.endsAt === undefined ? undefined : dto.endsAt ? new Date(dto.endsAt) : null,
        },
      });
      await this.audit.record({ action: 'banner.update', entity: 'Banner', entityId: id, oldValues: before, newValues: b }, tx);
      return b;
    });
  }

  async uploadImage(id: string, file: Express.Multer.File) {
    const before = await this.prisma.banner.findUnique({ where: { id } });
    if (!before) throw AppError.notFound('BANNER_NOT_FOUND', 'Banner not found');
    const stored = await this.storage.storeUpload('banners', file, ['image']);
    return this.prisma.tx(async (tx) => {
      const b = await tx.banner.update({ where: { id }, data: { imageUrl: stored.url } });
      await this.audit.record({ action: 'banner.image_upload', entity: 'Banner', entityId: id, oldValues: { imageUrl: before.imageUrl }, newValues: { imageUrl: stored.url } }, tx);
      return b;
    });
  }

  async reorder(dto: ReorderDto) {
    await this.prisma.tx(async (tx) => {
      for (const item of dto.items) await tx.banner.update({ where: { id: item.id }, data: { sortOrder: item.sortOrder } });
      await this.audit.record({ action: 'banner.reorder', entity: 'Banner', newValues: dto.items }, tx);
    });
    return this.list();
  }

  async remove(id: string) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.banner.findUnique({ where: { id } });
      if (!before) throw AppError.notFound('BANNER_NOT_FOUND', 'Banner not found');
      await tx.banner.delete({ where: { id } });
      await this.audit.record({ action: 'banner.delete', entity: 'Banner', entityId: id, oldValues: before }, tx);
      return { success: true };
    });
  }
}

@ApiTags('homepage')
@Controller('homepage')
class HomepageController {
  constructor(private readonly homepage: HomepageService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Hero, currently showing, upcoming, most watched and promotional banners' })
  get() {
    return this.homepage.homepage();
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.BANNERS_MANAGE)
  @Get('banners')
  list() {
    return this.homepage.list();
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.BANNERS_MANAGE)
  @Post('banners')
  create(@Body() dto: CreateBannerDto) {
    return this.homepage.create(dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.BANNERS_MANAGE)
  @Put('banners/order')
  reorder(@Body() dto: ReorderDto) {
    return this.homepage.reorder(dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.BANNERS_MANAGE)
  @Patch('banners/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBannerDto) {
    return this.homepage.update(id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.BANNERS_MANAGE)
  @Post('banners/:id/image')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  image(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File) {
    return this.homepage.uploadImage(id, file);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.BANNERS_MANAGE)
  @Delete('banners/:id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.homepage.remove(id);
  }
}

@Module({ controllers: [HomepageController], providers: [HomepageService] })
export class HomepageModule {}
