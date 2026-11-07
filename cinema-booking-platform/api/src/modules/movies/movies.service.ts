import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { paginate, skipTake } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { cinemaDayStart } from '../../common/utils/format';
import { StorageService } from '../../infrastructure/storage/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AddMediaUrlDto, AdminMovieQueryDto, CreateMovieDto, MovieQueryDto, PublishMovieDto, UpdateMovieDto } from './movies.dto';

const listInclude = {
  genres: { include: { genre: true } },
} satisfies Prisma.MovieInclude;

@Injectable()
export class MoviesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private where(q: MovieQueryDto, publicOnly: boolean): Prisma.MovieWhereInput {
    const s = q.search?.trim();
    const where: Prisma.MovieWhereInput = {
      isPublished: publicOnly ? true : (q as AdminMovieQueryDto).published,
      status: q.status,
      genres: q.genreId ? { some: { genreId: q.genreId } } : undefined,
      OR: s
        ? [
            { title: { contains: s, mode: 'insensitive' } },
            { titleAr: { contains: s, mode: 'insensitive' } },
            { originalTitle: { contains: s, mode: 'insensitive' } },
            { director: { contains: s, mode: 'insensitive' } },
            { cast: { has: s } },
          ]
        : undefined,
    };
    if (q.language) {
      where.AND = [
        { OR: [{ audioLanguage: { equals: q.language, mode: 'insensitive' } }, { originalLanguage: { equals: q.language, mode: 'insensitive' } }, { subtitleLanguages: { has: q.language } }] },
      ];
    }
    if (q.date) {
      const from = cinemaDayStart(q.date.slice(0, 10));
      const to = new Date(from.getTime() + 86_400_000);
      where.showtimes = { some: { status: 'SCHEDULED', startsAt: { gte: from, lt: to } } };
    }
    return where;
  }

  async listPublic(q: MovieQueryDto) {
    const where = this.where(q, true);
    const orderBy: Prisma.MovieOrderByWithRelationInput =
      q.sort === 'title' ? { title: 'asc' } : q.sort === 'createdAt' ? { createdAt: 'desc' } : { releaseDate: 'desc' };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.movie.findMany({ where, orderBy, ...skipTake(q), include: listInclude }),
      this.prisma.movie.count({ where }),
    ]);
    return paginate(items, total, q);
  }

  async listAdmin(q: AdminMovieQueryDto) {
    const where = this.where(q, false);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.movie.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...skipTake(q),
        include: { ...listInclude, _count: { select: { showtimes: true, media: true } } },
      }),
      this.prisma.movie.count({ where }),
    ]);
    return paginate(items, total, q);
  }

  async get(id: string, includeUnpublished: boolean) {
    const movie = await this.prisma.movie.findUnique({
      where: { id },
      include: {
        ...listInclude,
        media: { orderBy: [{ type: 'asc' }, { sortOrder: 'asc' }] },
        showtimes: {
          where: { status: 'SCHEDULED', startsAt: { gt: new Date() } },
          orderBy: { startsAt: 'asc' },
          include: { hall: { select: { id: true, nameEn: true, nameAr: true } }, format: { select: { code: true, nameEn: true, nameAr: true } } },
        },
      },
    });
    if (!movie || (!includeUnpublished && !movie.isPublished)) throw AppError.notFound('MOVIE_NOT_FOUND', 'Movie not found');
    return { ...movie, bookable: this.isBookable(movie) };
  }

  /** A movie is bookable when it is published, AVAILABLE, and within its booking window. */
  isBookable(m: { isPublished: boolean; status: string; bookingStartAt: Date | null; bookingEndAt: Date | null }, now = new Date()): boolean {
    if (!m.isPublished || m.status !== 'AVAILABLE') return false;
    if (m.bookingStartAt && now < m.bookingStartAt) return false;
    if (m.bookingEndAt && now > m.bookingEndAt) return false;
    return true;
  }

  private data(dto: UpdateMovieDto): Prisma.MovieUncheckedUpdateInput {
    const { genreIds: _g, releaseDate, bookingStartAt, bookingEndAt, ...rest } = dto;
    return {
      ...rest,
      releaseDate: releaseDate === undefined ? undefined : releaseDate ? new Date(releaseDate) : null,
      bookingStartAt: bookingStartAt === undefined ? undefined : bookingStartAt ? new Date(bookingStartAt) : null,
      bookingEndAt: bookingEndAt === undefined ? undefined : bookingEndAt ? new Date(bookingEndAt) : null,
    };
  }

  private validateWindow(start?: Date | null, end?: Date | null) {
    if (start && end && end <= start) throw AppError.badRequest('BOOKING_WINDOW_INVALID', 'Booking end must be after booking start');
  }

  async create(dto: CreateMovieDto) {
    this.validateWindow(dto.bookingStartAt ? new Date(dto.bookingStartAt) : null, dto.bookingEndAt ? new Date(dto.bookingEndAt) : null);
    return this.prisma.tx(async (tx) => {
      const movie = await tx.movie.create({
        data: {
          ...(this.data(dto) as Prisma.MovieUncheckedCreateInput),
          genres: dto.genreIds?.length ? { create: dto.genreIds.map((genreId) => ({ genreId })) } : undefined,
        },
        include: listInclude,
      });
      await this.audit.record({ action: 'movie.create', entity: 'Movie', entityId: movie.id, newValues: movie }, tx);
      return movie;
    });
  }

  async update(id: string, dto: UpdateMovieDto) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.movie.findUnique({ where: { id }, include: listInclude });
      if (!before) throw AppError.notFound('MOVIE_NOT_FOUND', 'Movie not found');
      const data = this.data(dto);
      this.validateWindow(
        data.bookingStartAt !== undefined ? (data.bookingStartAt as Date | null) : before.bookingStartAt,
        data.bookingEndAt !== undefined ? (data.bookingEndAt as Date | null) : before.bookingEndAt,
      );
      if (dto.durationMinutes && dto.durationMinutes !== before.durationMinutes) {
        const future = await tx.showtime.count({ where: { movieId: id, status: 'SCHEDULED', startsAt: { gt: new Date() } } });
        if (future > 0) {
          throw AppError.conflict('DURATION_LOCKED', 'Duration cannot change while future showtimes exist; reschedule them first', { future });
        }
      }
      if (dto.genreIds) {
        await tx.movieGenre.deleteMany({ where: { movieId: id } });
        if (dto.genreIds.length) await tx.movieGenre.createMany({ data: dto.genreIds.map((genreId) => ({ movieId: id, genreId })) });
      }
      const movie = await tx.movie.update({ where: { id }, data, include: listInclude });
      await this.audit.record({ action: 'movie.update', entity: 'Movie', entityId: id, oldValues: before, newValues: movie }, tx);
      return movie;
    });
  }

  async publish(id: string, dto: PublishMovieDto) {
    const movie = await this.prisma.tx(async (tx) => {
      const before = await tx.movie.findUnique({ where: { id } });
      if (!before) throw AppError.notFound('MOVIE_NOT_FOUND', 'Movie not found');
      const updated = await tx.movie.update({
        where: { id },
        data: { isPublished: dto.isPublished, publishedAt: dto.isPublished ? (before.publishedAt ?? new Date()) : before.publishedAt },
      });
      await this.audit.record(
        { action: dto.isPublished ? 'movie.publish' : 'movie.unpublish', entity: 'Movie', entityId: id, oldValues: { isPublished: before.isPublished }, newValues: { isPublished: dto.isPublished } },
        tx,
      );
      return updated;
    });
    if (dto.isPublished && dto.notifyCustomers) {
      this.notifications.broadcastToCustomers(
        'NEW_MOVIE',
        { movie: movie.titleAr ? `${movie.title} / ${movie.titleAr}` : movie.title, releaseDate: movie.releaseDate?.toISOString().slice(0, 10) },
        { movieId: movie.id },
      );
    }
    return movie;
  }

  async remove(id: string) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.movie.findUnique({ where: { id }, include: { _count: { select: { showtimes: true } } } });
      if (!before) throw AppError.notFound('MOVIE_NOT_FOUND', 'Movie not found');
      if (before._count.showtimes > 0) {
        throw AppError.conflict('MOVIE_HAS_SHOWTIMES', 'Movies with showtimes cannot be deleted; mark them Finished instead');
      }
      await tx.movie.delete({ where: { id } });
      await this.audit.record({ action: 'movie.delete', entity: 'Movie', entityId: id, oldValues: before }, tx);
      return { success: true };
    });
  }

  async uploadPoster(id: string, file: Express.Multer.File) {
    const before = await this.prisma.movie.findUnique({ where: { id } });
    if (!before) throw AppError.notFound('MOVIE_NOT_FOUND', 'Movie not found');
    const stored = await this.storage.storeUpload('posters', file, ['image']);
    return this.prisma.tx(async (tx) => {
      const movie = await tx.movie.update({ where: { id }, data: { posterUrl: stored.url } });
      await tx.movieMedia.create({ data: { movieId: id, type: 'POSTER', url: stored.url, storageKey: stored.key, mimeType: stored.mimeType, sizeBytes: stored.sizeBytes } });
      await this.audit.record({ action: 'movie.poster_upload', entity: 'Movie', entityId: id, oldValues: { posterUrl: before.posterUrl }, newValues: { posterUrl: stored.url } }, tx);
      return movie;
    });
  }

  async uploadMedia(id: string, type: 'IMAGE' | 'TRAILER', file: Express.Multer.File, caption?: string) {
    if (!(await this.prisma.movie.findUnique({ where: { id } }))) throw AppError.notFound('MOVIE_NOT_FOUND', 'Movie not found');
    const stored = await this.storage.storeUpload('movie-media', file, type === 'TRAILER' ? ['video'] : ['image']);
    return this.prisma.tx(async (tx) => {
      const count = await tx.movieMedia.count({ where: { movieId: id, type } });
      const media = await tx.movieMedia.create({
        data: { movieId: id, type, url: stored.url, storageKey: stored.key, mimeType: stored.mimeType, sizeBytes: stored.sizeBytes, caption, sortOrder: count },
      });
      await this.audit.record({ action: 'movie.media_upload', entity: 'MovieMedia', entityId: media.id, newValues: media }, tx);
      return media;
    });
  }

  async addMediaUrl(id: string, dto: AddMediaUrlDto) {
    if (!(await this.prisma.movie.findUnique({ where: { id } }))) throw AppError.notFound('MOVIE_NOT_FOUND', 'Movie not found');
    return this.prisma.tx(async (tx) => {
      const media = await tx.movieMedia.create({ data: { movieId: id, type: dto.type, url: dto.url, caption: dto.caption, sortOrder: dto.sortOrder ?? 0 } });
      if (dto.type === 'POSTER') await tx.movie.update({ where: { id }, data: { posterUrl: dto.url } });
      if (dto.type === 'TRAILER') {
        const m = await tx.movie.findUniqueOrThrow({ where: { id } });
        if (!m.trailerUrl) await tx.movie.update({ where: { id }, data: { trailerUrl: dto.url } });
      }
      await this.audit.record({ action: 'movie.media_add', entity: 'MovieMedia', entityId: media.id, newValues: media }, tx);
      return media;
    });
  }

  async removeMedia(movieId: string, mediaId: string) {
    const media = await this.prisma.movieMedia.findFirst({ where: { id: mediaId, movieId } });
    if (!media) throw AppError.notFound('MEDIA_NOT_FOUND', 'Media not found');
    await this.prisma.tx(async (tx) => {
      await tx.movieMedia.delete({ where: { id: mediaId } });
      await this.audit.record({ action: 'movie.media_delete', entity: 'MovieMedia', entityId: mediaId, oldValues: media }, tx);
    });
    await this.storage.remove(media.storageKey);
    return { success: true };
  }
}
