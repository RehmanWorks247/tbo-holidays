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
    headers: z
      .strictObject({
        'List-Unsubscribe': z.string().regex(/^<https:\/\/[^<>\s]+>$/),
        'List-Unsubscribe-Post': z.literal('List-Unsubscribe=One-Click'),
      })
      .optional(),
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

  get simulated() {
    return (
      this.config.get('EMAIL_FROM', { infer: true })?.toLowerCase() === 'onboarding@resend.dev'
    );
  }

  // The temporary sender exercises the provider without forwarding travel data, links or recipients.
  prepare(kind: string, payload: EmailPayload): EmailPayload {
    if (!this.simulated) return payload;
    const label = z
      .string()
      .regex(/^[a-z-]{1,40}$/)
      .parse(kind);
    const subject = 'Best Holidays · Test · ' + label.replaceAll('-', ' ');
    const text = 'This is a simulated notification. No email was sent to a traveller.';
    return {
      from: 'onboarding@resend.dev',
      to: ['delivered+best-holidays@resend.dev'],
      subject,
      text,
      html: '<h1>' + subject + '</h1><p>' + text + '</p>',
    };
  }

  assertRecipient(payload: EmailPayload) {
    const from = this.config.get('EMAIL_FROM', { infer: true });
    if (
      from !== payload.from ||
      (from.toLowerCase().endsWith('@resend.dev') &&
        !/^(delivered|bounced|complained|suppressed)(\+[a-z0-9-]+)?@resend\.dev$/i.test(
          payload.to[0] ?? '',
        ))
    )
      throw new DomainError(
        'EMAIL_SENDER_RESTRICTED',
        'This sender cannot deliver to that address.',
        503,
      );
  }

  async send(payload: EmailPayload, idempotencyKey: string): Promise<string> {
    this.assertConfigured();
    this.assertRecipient(emailPayloadSchema.parse(payload));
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
      if (response.status === 429)
        throw new DomainError('EMAIL_RATE_LIMIT', 'Email sending is temporarily limited.', 503);
      if ([400, 401, 403, 422].includes(response.status))
        throw new DomainError('EMAIL_REJECTED', 'The email provider rejected the request.', 503);
      if (!response.ok) throw new Error('Email provider request failed.');
      return z.object({ id: z.uuid() }).parse(await response.json()).id;
    } catch (error) {
      if (error instanceof DomainError) throw error;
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
