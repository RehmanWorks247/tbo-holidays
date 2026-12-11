import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Webhook } from 'svix';
import { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';

export const emailPayloadSchema = z
  .object({
    from: z.email(),
    to: z.array(z.email()).length(1),
    subject: z.string().min(1),
    html: z.string().min(1),
    text: z.string().min(1),
  })
  .strict();
export type EmailPayload = z.infer<typeof emailPayloadSchema>;
const eventSchema = z.object({
  type: z.string(),
  created_at: z.iso.datetime({ offset: true }),
  data: z.object({ email_id: z.uuid() }),
});

@Injectable()
export class ResendEmailProvider {
  constructor(private readonly config: ConfigService<Environment, true>) {}

  assertConfigured(): void {
    if (
      this.config.get('EMAIL_PROVIDER', { infer: true }) !== 'resend' ||
      !this.config.get('RESEND_API_KEY', { infer: true }) ||
      !this.config.get('EMAIL_FROM', { infer: true })
    )
      throw new DomainError(
        'NOTIFICATIONS_NOT_CONFIGURED',
        'Transactional email is not configured.',
        503,
      );
  }

  async send(payload: EmailPayload, idempotencyKey: string): Promise<string> {
    this.assertConfigured();
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: `Bearer ${this.config.get('RESEND_API_KEY', { infer: true })}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(emailPayloadSchema.parse(payload)),
      });
      if (!response.ok) throw new Error('Email provider request failed.');
      return z.object({ id: z.uuid() }).parse(await response.json()).id;
    } catch {
      throw new DomainError('EMAIL_OUTCOME_UNKNOWN', 'Email delivery is being checked.', 503);
    }
  }

  verifyWebhook(
    rawBody: Buffer | undefined,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ) {
    const secret = this.config.get('RESEND_WEBHOOK_SECRET', { infer: true });
    const id = headers['svix-id'];
    const timestamp = headers['svix-timestamp'];
    const signature = headers['svix-signature'];
    if (
      !secret ||
      !rawBody?.length ||
      typeof id !== 'string' ||
      typeof timestamp !== 'string' ||
      typeof signature !== 'string'
    )
      throw new DomainError(
        'INVALID_WEBHOOK_SIGNATURE',
        'Webhook signature verification failed.',
        401,
      );
    let payload: unknown;
    try {
      payload = new Webhook(secret).verify(rawBody.toString('utf8'), {
        'svix-id': id,
        'svix-timestamp': timestamp,
        'svix-signature': signature,
      });
    } catch {
      throw new DomainError(
        'INVALID_WEBHOOK_SIGNATURE',
        'Webhook signature verification failed.',
        401,
      );
    }
    const envelope = z.object({ type: z.string() }).safeParse(payload);
    if (!envelope.success)
      throw new DomainError('EMAIL_EVENT_INVALID', 'The delivery event is invalid.', 400);
    if (
      ![
        'email.sent',
        'email.delivered',
        'email.delivery_delayed',
        'email.bounced',
        'email.complained',
        'email.failed',
        'email.suppressed',
      ].includes(envelope.data.type)
    )
      return null;
    const parsed = eventSchema.safeParse(payload);
    if (!parsed.success)
      throw new DomainError('EMAIL_EVENT_INVALID', 'The delivery event is invalid.', 400);
    return { ...parsed.data, id };
  }
}
