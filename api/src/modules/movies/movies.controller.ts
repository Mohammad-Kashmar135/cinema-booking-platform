import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '../../common/constants/rbac';
import { CurrentUser, OptionalAuth, RequirePermissions } from '../../common/decorators/auth.decorators';
import type { AuthUser } from '../../common/types/auth-user';
import { hasPermission } from '../auth/user-context.service';
import { AddMediaUrlDto, AdminMovieQueryDto, CreateMovieDto, MovieQueryDto, PublishMovieDto, UpdateMovieDto, UploadMediaDto } from './movies.dto';
import { MoviesService } from './movies.service';

const fileSchema = { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, type: { type: 'string' }, caption: { type: 'string' } } } };

@ApiTags('movies')
@Controller('movies')
export class MoviesController {
  constructor(private readonly movies: MoviesService) {}

  @OptionalAuth()
  @Get()
  @ApiOperation({ summary: 'Browse published movies (search, genre, status, language, date filters)' })
  list(@Query() q: MovieQueryDto) {
    return this.movies.listPublic(q);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.MOVIES_MANAGE)
  @Get('admin/list')
  @ApiOperation({ summary: 'All movies including drafts (admin)' })
  adminList(@Query() q: AdminMovieQueryDto) {
    return this.movies.listAdmin(q);
  }

  @OptionalAuth()
  @Get(':id')
  @ApiOperation({ summary: 'Movie details with media and upcoming showtimes' })
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user?: AuthUser) {
    return this.movies.get(id, Boolean(user && hasPermission(user, PERMISSIONS.MOVIES_MANAGE)));
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.MOVIES_MANAGE)
  @Post()
  create(@Body() dto: CreateMovieDto) {
    return this.movies.create(dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.MOVIES_MANAGE)
  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMovieDto) {
    return this.movies.update(id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.MOVIES_MANAGE)
  @Post(':id/publish')
  @ApiOperation({ summary: 'Publish or unpublish; optionally notify customers of a new movie' })
  publish(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PublishMovieDto) {
    return this.movies.publish(id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.MOVIES_MANAGE)
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.movies.remove(id);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.MOVIES_MANAGE)
  @Post(':id/poster')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody(fileSchema)
  poster(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File) {
    return this.movies.uploadPoster(id, file);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.MOVIES_MANAGE)
  @Post(':id/media/upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 250 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody(fileSchema)
  @ApiOperation({ summary: 'Upload a gallery image or trailer video (stored outside PostgreSQL)' })
  uploadMedia(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File, @Body() dto: UploadMediaDto) {
    return this.movies.uploadMedia(id, dto.type, file, dto.caption);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.MOVIES_MANAGE)
  @Post(':id/media')
  @ApiOperation({ summary: 'Attach external image/trailer/poster URL' })
  addMedia(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AddMediaUrlDto) {
    return this.movies.addMediaUrl(id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.MOVIES_MANAGE)
  @Delete(':id/media/:mediaId')
  removeMedia(@Param('id', ParseUUIDPipe) id: string, @Param('mediaId', ParseUUIDPipe) mediaId: string) {
    return this.movies.removeMedia(id, mediaId);
  }
}
