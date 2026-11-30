import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import { CreateFormatDto, CreatePriceRuleDto, PriceRuleQueryDto, UpdateFormatDto, UpdatePriceRuleDto } from './showtimes.dto';

/** Screening formats (2D/3D/IMAX/VIP…) and the seat pricing rule hierarchy. */
@Injectable()
export class PricingAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  listFormats(includeInactive = false) {
    return this.prisma.screeningFormat.findMany({ where: includeInactive ? undefined : { isActive: true }, orderBy: { createdAt: 'asc' } });
  }

  async createFormat(dto: CreateFormatDto) {
    return this.prisma.tx(async (tx) => {
      const f = await tx.screeningFormat.create({ data: dto });
      await this.audit.record({ action: 'format.create', entity: 'ScreeningFormat', entityId: f.id, newValues: f }, tx);
      return f;
    });
  }

  async updateFormat(id: string, dto: UpdateFormatDto) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.screeningFormat.findUnique({ where: { id } });
      if (!before) throw AppError.notFound('FORMAT_NOT_FOUND', 'Format not found');
      const f = await tx.screeningFormat.update({ where: { id }, data: dto });
      await this.audit.record({ action: 'format.update', entity: 'ScreeningFormat', entityId: id, oldValues: before, newValues: f }, tx);
      return f;
    });
  }

  listRules(q: PriceRuleQueryDto) {
    return this.prisma.priceRule.findMany({
      where: { formatId: q.formatId, movieId: q.movieId, showtimeId: q.showtimeId },
      orderBy: { createdAt: 'desc' },
      include: {
        format: { select: { code: true, nameEn: true, nameAr: true } },
        movie: { select: { title: true, titleAr: true } },
        showtime: { select: { startsAt: true } },
        level: { select: { code: true, nameEn: true, nameAr: true } },
        section: { select: { code: true, nameEn: true, nameAr: true } },
      },
    });
  }

  async createRule(dto: CreatePriceRuleDto) {
    if (!dto.formatId && !dto.movieId && !dto.showtimeId) {
      throw AppError.badRequest('PRICE_RULE_SCOPE_REQUIRED', 'A rule must target a format, movie or showtime');
    }
    if (dto.sectionId) {
      const section = await this.prisma.hallSection.findUnique({ where: { id: dto.sectionId } });
      if (!section) throw AppError.badRequest('SECTION_NOT_FOUND', 'Section not found');
      if (dto.levelId && section.levelId !== dto.levelId) throw AppError.badRequest('SECTION_LEVEL_MISMATCH', 'Section is not part of the level');
    }
    return this.prisma.tx(async (tx) => {
      const rule = await tx.priceRule.create({ data: dto });
      await this.audit.record({ action: 'price_rule.create', entity: 'PriceRule', entityId: rule.id, newValues: rule }, tx);
      return rule;
    });
  }

  async updateRule(id: string, dto: UpdatePriceRuleDto) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.priceRule.findUnique({ where: { id } });
      if (!before) throw AppError.notFound('PRICE_RULE_NOT_FOUND', 'Price rule not found');
      const rule = await tx.priceRule.update({ where: { id }, data: dto });
      await this.audit.record({ action: 'price_rule.update', entity: 'PriceRule', entityId: id, oldValues: before, newValues: rule }, tx);
      return rule;
    });
  }

  async deleteRule(id: string) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.priceRule.findUnique({ where: { id } });
      if (!before) throw AppError.notFound('PRICE_RULE_NOT_FOUND', 'Price rule not found');
      await tx.priceRule.delete({ where: { id } });
      await this.audit.record({ action: 'price_rule.delete', entity: 'PriceRule', entityId: id, oldValues: before }, tx);
      return { success: true };
    });
  }
}
