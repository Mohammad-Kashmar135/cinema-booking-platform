import { Injectable } from '@nestjs/common';
import { WalletTxType } from '@prisma/client';
import { paginate, skipTake } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';

interface Movement {
  userId: string;
  amount: number;
  type: WalletTxType;
  reason: string;
  bookingId?: string;
  paymentId?: string;
  performedById?: string | null;
}

/**
 * SYP wallet with an append-only ledger. Balances never expire and can only pay for a booking in
 * full (no partial or mixed payments). Every movement locks the wallet row (SELECT … FOR UPDATE)
 * inside the caller's transaction, and the balance is protected by a CHECK (balance >= 0).
 */
@Injectable()
export class WalletService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async lock(tx: Tx, userId: string) {
    await tx.wallet.upsert({ where: { userId }, create: { userId }, update: {} });
    const rows = await tx.$queryRaw<{ id: string; balance: number }[]>`SELECT id, balance FROM wallets WHERE "userId" = ${userId}::uuid FOR UPDATE`;
    return rows[0];
  }

  async credit(tx: Tx, m: Movement) {
    if (!Number.isInteger(m.amount) || m.amount <= 0) throw AppError.badRequest('AMOUNT_INVALID', 'Amount must be a positive whole number');
    const wallet = await this.lock(tx, m.userId);
    const balanceAfter = wallet.balance + m.amount;
    await tx.wallet.update({ where: { id: wallet.id }, data: { balance: balanceAfter } });
    return tx.walletTransaction.create({
      data: { walletId: wallet.id, type: m.type, amount: m.amount, balanceAfter, reason: m.reason, bookingId: m.bookingId, paymentId: m.paymentId, performedById: m.performedById ?? undefined },
    });
  }

  async debit(tx: Tx, m: Movement) {
    if (!Number.isInteger(m.amount) || m.amount <= 0) throw AppError.badRequest('AMOUNT_INVALID', 'Amount must be a positive whole number');
    const wallet = await this.lock(tx, m.userId);
    if (wallet.balance < m.amount) {
      throw AppError.badRequest('WALLET_INSUFFICIENT', 'Wallet balance must cover the full amount', { balance: wallet.balance, required: m.amount });
    }
    const balanceAfter = wallet.balance - m.amount;
    await tx.wallet.update({ where: { id: wallet.id }, data: { balance: balanceAfter } });
    return tx.walletTransaction.create({
      data: { walletId: wallet.id, type: m.type, amount: -m.amount, balanceAfter, reason: m.reason, bookingId: m.bookingId, paymentId: m.paymentId, performedById: m.performedById ?? undefined },
    });
  }

  async summary(userId: string, q: { page: number; pageSize: number }) {
    const wallet = await this.prisma.wallet.upsert({ where: { userId }, create: { userId }, update: {} });
    const [items, total] = await this.prisma.$transaction([
      this.prisma.walletTransaction.findMany({
        where: { walletId: wallet.id },
        orderBy: { createdAt: 'desc' },
        ...skipTake(q),
        include: { booking: { select: { bookingNumber: true } } },
      }),
      this.prisma.walletTransaction.count({ where: { walletId: wallet.id } }),
    ]);
    return { balance: wallet.balance, currency: 'SYP', ledger: paginate(items, total, q) };
  }

  /** Manual admin adjustment (credit or debit) with mandatory reason and audit trail. */
  async adjust(userId: string, amount: number, reason: string, actorId: string) {
    if (!reason?.trim()) throw AppError.badRequest('REASON_REQUIRED', 'A reason is required');
    if (amount === 0 || !Number.isInteger(amount)) throw AppError.badRequest('AMOUNT_INVALID', 'Amount must be a non-zero whole number');
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status === 'DELETED') throw AppError.notFound('USER_NOT_FOUND', 'User not found');
    return this.prisma.tx(async (tx) => {
      const before = await this.lock(tx, userId);
      const entry =
        amount > 0
          ? await this.credit(tx, { userId, amount, type: 'ADJUSTMENT', reason, performedById: actorId })
          : await this.debit(tx, { userId, amount: -amount, type: 'ADJUSTMENT', reason, performedById: actorId });
      await this.audit.record(
        { action: 'wallet.adjust', entity: 'Wallet', entityId: before.id, oldValues: { balance: before.balance }, newValues: { balance: entry.balanceAfter, amount }, reason },
        tx,
      );
      return entry;
    });
  }
}
