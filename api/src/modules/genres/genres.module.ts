import { Body, Controller, Delete, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length, Matches } from 'class-validator';
import { PERMISSIONS } from '../../common/constants/rbac';
import { Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class CreateGenreDto {
  @ApiProperty({ example: 'action' }) @Transform(trim) @Matches(/^[a-z0-9-]{2,60}$/) slug!: string;
  @ApiProperty({ example: 'Action' }) @Transform(trim) @IsString() @Length(1, 80) nameEn!: string;
  @ApiProperty({ example: 'أكشن' }) @Transform(trim) @IsString() @Length(1, 80) nameAr!: string;
}
class UpdateGenreDto extends PartialType(CreateGenreDto) {}

@Injectable()
export class GenresService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list() {
    return this.prisma.genre.findMany({ orderBy: { nameEn: 'asc' }, include: { _count: { select: { movies: true } } } });
  }

  async create(dto: CreateGenreDto) {
    return this.prisma.tx(async (tx) => {
      const genre = await tx.genre.create({ data: dto });
      await this.audit.record({ action: 'genre.create', entity: 'Genre', entityId: genre.id, newValues: genre }, tx);
      return genre;
    });
  }

  async update(id: string, dto: UpdateGenreDto) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.genre.findUnique({ where: { id } });
      if (!before) throw AppError.notFound('GENRE_NOT_FOUND', 'Genre not found');
      const genre = await tx.genre.update({ where: { id }, data: dto });
      await this.audit.record({ action: 'genre.update', entity: 'Genre', entityId: id, oldValues: before, newValues: genre }, tx);
      return genre;
    });
  }

  async remove(id: string) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.genre.findUnique({ where: { id } });
      if (!before) throw AppError.notFound('GENRE_NOT_FOUND', 'Genre not found');
      await tx.genre.delete({ where: { id } });
      await this.audit.record({ action: 'genre.delete', entity: 'Genre', entityId: id, oldValues: before }, tx);
      return { success: true };
    });
  }
}

@ApiTags('genres')
@Controller('genres')
class GenresController {
  constructor(private readonly genres: GenresService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List genres' })
  list() {
    return this.genres.list();
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.GENRES_MANAGE)
  @Post()
  create(@Body() dto: CreateGenreDto) {
    return this.genres.create(dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.GENRES_MANAGE)
  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateGenreDto) {
    return this.genres.update(id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.GENRES_MANAGE)
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.genres.remove(id);
  }
}

@Module({ controllers: [GenresController], providers: [GenresService] })
export class GenresModule {}
