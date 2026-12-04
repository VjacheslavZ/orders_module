import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import type { Env } from '../../../config/env.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Port: swap the SMTP implementation for SES / SendGrid in production. */
export abstract class EmailSender {
  abstract send(message: EmailMessage): Promise<void>;
}

/** Sends to the local Mailpit SMTP server; can fail on purpose to demo retries. */
@Injectable()
export class SmtpEmailSender extends EmailSender {
  private readonly logger = new Logger(SmtpEmailSender.name);
  private readonly transport: Transporter;
  private readonly from: string;
  private readonly failureRate: number;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.transport = createTransport({
      host: config.get('SMTP_HOST', { infer: true }),
      port: config.get('SMTP_PORT', { infer: true }),
      secure: false,
    });
    this.from = config.get('EMAIL_FROM', { infer: true });
    this.failureRate = config.get('EMAIL_FAILURE_RATE', { infer: true });
  }

  async send(message: EmailMessage): Promise<void> {
    if (Math.random() < this.failureRate) {
      throw new Error('Simulated email provider failure');
    }
    await this.transport.sendMail({ from: this.from, ...message });
    this.logger.log(`Email "${message.subject}" sent to ${message.to}`);
  }
}
