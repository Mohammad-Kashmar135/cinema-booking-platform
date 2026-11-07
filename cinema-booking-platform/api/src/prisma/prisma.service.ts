import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

export type Tx = Prisma.TransactionClient;
export type Db = PrismaClient | Tx;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({ log: [{ emit: 'stdout', level: 'warn' }, { emit: 'stdout', level: 'error' }] });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /** Run a serializable-safe interactive transaction with sensible timeouts. */
  tx<T>(fn: (tx: Tx) => Promise<T>, opts?: { isolationLevel?: Prisma.TransactionIsolationLevel }): Promise<T> {
    return this.$transaction(fn, { maxWait: 10_000, timeout: 30_000, ...opts });
  }
}
