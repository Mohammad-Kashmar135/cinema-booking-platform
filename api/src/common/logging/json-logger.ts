import { LoggerService, LogLevel } from '@nestjs/common';
import { RequestContext } from '../context/request-context';

const ORDER: LogLevel[] = ['verbose', 'debug', 'log', 'warn', 'error', 'fatal'];

/** Structured single-line JSON logger (stdout), enriched with request id and user id. */
export class JsonLogger implements LoggerService {
  private readonly minIndex: number;

  constructor(minLevel: LogLevel = 'log') {
    this.minIndex = ORDER.indexOf(minLevel);
  }

  private write(level: LogLevel, message: unknown, context?: string, extra?: Record<string, unknown>) {
    if (ORDER.indexOf(level) < this.minIndex) return;
    const ctx = RequestContext.get();
    const entry: Record<string, unknown> = {
      ts: new Date().toISOString(),
      level,
      context,
      requestId: ctx?.requestId,
      userId: ctx?.user?.id,
    };
    if (message instanceof Error) {
      entry.msg = message.message;
      entry.stack = message.stack;
    } else if (typeof message === 'object' && message !== null) {
      Object.assign(entry, message);
    } else {
      entry.msg = message;
    }
    if (extra) Object.assign(entry, extra);
    const line = JSON.stringify(entry);
    if (level === 'error' || level === 'fatal') process.stderr.write(line + '\n');
    else process.stdout.write(line + '\n');
  }

  log(message: unknown, context?: string) {
    this.write('log', message, context);
  }
  error(message: unknown, trace?: string, context?: string) {
    this.write('error', message, context, trace ? { stack: trace } : undefined);
  }
  warn(message: unknown, context?: string) {
    this.write('warn', message, context);
  }
  debug(message: unknown, context?: string) {
    this.write('debug', message, context);
  }
  verbose(message: unknown, context?: string) {
    this.write('verbose', message, context);
  }
  fatal(message: unknown, context?: string) {
    this.write('fatal', message, context);
  }
}
