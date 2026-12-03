import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_ENV, AppEnv } from '../config/env';

/** Delivery of password-reset tokens. Replace with SMS/email transport in the notifications phase. */
export abstract class MailPort {
  abstract sendPasswordReset(email: string, token: string): Promise<void>;
}

@Injectable()
export class ConsoleMail extends MailPort {
  private logger = new Logger('Mail');
  constructor(@Inject(APP_ENV) private env: AppEnv) { super(); }
  async sendPasswordReset(email: string, token: string) {
    if (this.env.nodeEnv === 'production')
      this.logger.warn(`Password reset requested for ${email} but no mail transport is configured`);
    else this.logger.log(`[DEV ONLY] password reset token for ${email}: ${token}`);
  }
}
