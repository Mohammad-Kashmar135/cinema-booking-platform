import { Injectable } from '@nestjs/common';

export interface OutboxMessage {
  channel: 'EMAIL' | 'SMS';
  to: string;
  subject?: string;
  text: string;
  attachments?: string[];
  at: Date;
}

/**
 * Development-only capture of messages that would have been sent by email/SMS
 * when no real provider is configured. Bounded ring buffer; never used in production.
 */
@Injectable()
export class MockOutbox {
  private readonly messages: OutboxMessage[] = [];
  private readonly limit = 200;

  push(message: Omit<OutboxMessage, 'at'>): void {
    this.messages.push({ ...message, at: new Date() });
    if (this.messages.length > this.limit) this.messages.shift();
  }

  list(to?: string): OutboxMessage[] {
    return to ? this.messages.filter((m) => m.to === to) : [...this.messages];
  }

  latest(to: string): OutboxMessage | undefined {
    for (let i = this.messages.length - 1; i >= 0; i--) if (this.messages[i].to === to) return this.messages[i];
    return undefined;
  }

  clear(): void {
    this.messages.length = 0;
  }
}
