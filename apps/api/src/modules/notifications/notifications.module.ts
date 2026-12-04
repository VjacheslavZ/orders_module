import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { EmailSender, SmtpEmailSender } from './email/email.sender.js';
import { NotificationsService } from './notifications.service.js';

@Module({
  imports: [OrdersModule],
  providers: [
    NotificationsService,
    { provide: EmailSender, useClass: SmtpEmailSender },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
