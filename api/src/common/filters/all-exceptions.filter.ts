import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { RequestContext } from '../context/request-context';

interface ErrorBody {
  statusCode: number;
  code: string;
  message: string | string[];
  details?: unknown;
  requestId?: string;
  path: string;
  timestamp: string;
}

/** Postgres SQLSTATE codes surfaced through Prisma raw queries / constraint violations. */
const PG = { UNIQUE: '23505', EXCLUSION: '23P01', CHECK: '23514', FK: '23503', PRIVILEGE: '42501' };

/**
 * Standardised error envelope. Internal details (stack traces, SQL) are logged, never returned.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const { status, code, message, details } = this.normalise(exception);

    // Expected domain errors (incl. 503 maintenance) are not logged as server faults.
    if (status >= 500 && !(exception instanceof HttpException)) {
      this.logger.error(exception instanceof Error ? exception : String(exception));
    }

    const body: ErrorBody = {
      statusCode: status,
      code,
      message,
      details,
      requestId: RequestContext.get()?.requestId,
      path: req.originalUrl ?? req.url,
      timestamp: new Date().toISOString(),
    };
    if (!res.headersSent) res.status(status).json(body);
  }

  private normalise(exception: unknown): { status: number; code: string; message: string | string[]; details?: unknown } {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      if (typeof response === 'object' && response !== null) {
        const r = response as Record<string, unknown>;
        return {
          status,
          code: (r.code as string) ?? (status === 400 && Array.isArray(r.message) ? 'VALIDATION_FAILED' : HttpStatus[status] ?? 'ERROR'),
          message: (r.message as string | string[]) ?? exception.message,
          details: r.details,
        };
      }
      return { status, code: HttpStatus[status] ?? 'ERROR', message: String(response) };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      switch (exception.code) {
        case 'P2002':
          return { status: 409, code: 'UNIQUE_CONSTRAINT', message: 'A record with these values already exists', details: { fields: exception.meta?.target } };
        case 'P2025':
          return { status: 404, code: 'NOT_FOUND', message: 'Record not found' };
        case 'P2003':
          return { status: 409, code: 'RELATION_CONSTRAINT', message: 'Operation violates a relation constraint' };
        case 'P2010':
        case 'P2034':
          break;
        default:
          break;
      }
      const pgCode = this.extractPgCode(exception);
      if (pgCode) return this.fromPgCode(pgCode);
    }

    const pgCode = this.extractPgCode(exception);
    if (pgCode) return this.fromPgCode(pgCode);

    return { status: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' };
  }

  private extractPgCode(exception: unknown): string | undefined {
    const text = exception instanceof Error ? exception.message : '';
    const meta = (exception as { meta?: { code?: string } })?.meta;
    if (meta?.code) return meta.code;
    const match = /(23505|23P01|23514|23503|42501)/.exec(text);
    if (match) return match[1];
    if (/exclusion constraint/i.test(text) || /showtimes_no_overlap_per_hall/.test(text)) return PG.EXCLUSION;
    if (/append-only/i.test(text)) return PG.PRIVILEGE;
    return undefined;
  }

  private fromPgCode(code: string) {
    switch (code) {
      case PG.UNIQUE:
        return { status: 409, code: 'UNIQUE_CONSTRAINT', message: 'A record with these values already exists' };
      case PG.EXCLUSION:
        return { status: 409, code: 'SHOWTIME_OVERLAP', message: 'Showtime overlaps another showtime in this hall' };
      case PG.CHECK:
        return { status: 400, code: 'CHECK_CONSTRAINT', message: 'Operation violates a data integrity rule' };
      case PG.FK:
        return { status: 409, code: 'RELATION_CONSTRAINT', message: 'Operation violates a relation constraint' };
      case PG.PRIVILEGE:
        return { status: 403, code: 'IMMUTABLE_RECORD', message: 'This record cannot be modified' };
      default:
        return { status: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' };
    }
  }
}
