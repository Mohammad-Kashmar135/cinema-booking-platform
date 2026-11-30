import { Global, Module } from '@nestjs/common';
import { MailService } from './mail.service';
import { MockOutbox } from './mock-outbox';
import { SmsService } from './sms.service';

@Global()
@Module({ providers: [MockOutbox, MailService, SmsService], exports: [MockOutbox, MailService, SmsService] })
export class MessagingModule {}
