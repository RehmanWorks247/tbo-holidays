import { createHash } from 'node:crypto';

import type { ConfigService } from '@nestjs/config';
import { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import type { SupplierFunding, SupplierPrice } from '../hotels/hotel-supplier';
import { assertMinorAmount, type CurrencyService } from '../pricing/currency.service';
import type { tboPreBookResponseSchema } from './dto/tbo.schemas';
import { readSupplierJson } from './tbo-response';

type Config = ConfigService<Environment, true>;
type HotelResult = z.infer<typeof tboPreBookResponseSchema>['HotelResult'][number];

export const paymentMode = {
  credit: 'Limit',
  'stored-card': 'SavedCard',
  'virtual-card': 'NewCard',
} as const;

export function fundingSource(config: Config, accountScope: string) {
  const mode = config.get('TBO_HOTEL_PAYMENT_MODE', { infer: true }) ?? 'Limit';
  const method = ({ Limit: 'credit', NewCard: 'virtual-card', SavedCard: 'stored-card' } as const)[
    mode
  ];
  const cardId = mode === 'Limit' ? null : config.get('TBO_ISSUING_CARD_ID', { infer: true });
  const sourceScope = createHash('sha256')
    .update(JSON.stringify([accountScope, mode, cardId]))
    .digest('hex');
  return { accountScope, sourceScope, method };
}

// Only throw this before Book has been sent. A failed issuer read has no charge side effect.
export function fundingUnavailable() {
  return new DomainError(
    'SUPPLIER_FUNDING_UNAVAILABLE',
    'The hotel supplier payment method is unavailable.',
    503,
  );
}

const text = z.string().trim().min(1).max(200);
const virtualCard = z.object({
  id: z.string(),
  object: z.literal('issuing.card'),
  status: z.literal('active'),
  type: z.literal('virtual'),
  livemode: z.boolean(),
  currency: z.string().regex(/^[a-z]{3}$/),
  exp_month: z.number().int().min(1).max(12),
  exp_year: z.number().int().min(2000).max(9999),
  latest_fraud_warning: z.null().optional(),
  cardholder: z.object({
    status: z.literal('active'),
    requirements: z.object({ disabled_reason: z.null().optional() }).optional(),
  }),
});
const billing = z.object({
  cardholder: z.object({
    individual: z.object({ first_name: text, last_name: text }),
    billing: z.object({
      address: z.object({
        line1: text,
        line2: z.string().max(200).nullish(),
        city: text,
        postal_code: text,
        country: z.string().regex(/^[A-Z]{2}$/),
      }),
    }),
  }),
});
const verification = z.object({ cvc: z.string().regex(/^\d{3,4}$/) });
const fullCard = verification.extend({ number: z.string().regex(/^\d{12,19}$/) });

/** Retrieve an existing agency virtual card. No card issuance, customer payment or durable storage. */
async function readAgencyCard(config: Config, currency: string, expand: ('number' | 'cvc')[]) {
  const id = config.get('TBO_ISSUING_CARD_ID', { infer: true });
  const key = config.get('TBO_ISSUING_SECRET_KEY', { infer: true });
  const environment = config.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true });
  if (!id || !key || !environment) throw fundingUnavailable();
  const url = new URL('https://api.stripe.com/v1/issuing/cards/' + encodeURIComponent(id));
  for (const name of expand) url.searchParams.append('expand[]', name);
  try {
    const response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(config.get('STRIPE_API_TIMEOUT_MS', { infer: true })),
    });
    if (!response.ok) throw fundingUnavailable();
    const body = await readSupplierJson(response, 128_000);
    const card = virtualCard.parse(body);
    if (
      card.id !== id ||
      card.livemode !== (environment === 'production') ||
      card.currency.toUpperCase() !== currency ||
      Date.UTC(card.exp_year, card.exp_month) <= Date.now()
    )
      throw fundingUnavailable();
    return { body, card };
  } catch {
    // Never propagate issuer errors, bodies, validation details or headers.
    throw fundingUnavailable();
  }
}

export async function quoteFunding(
  config: Config,
  money: CurrencyService,
  source: ReturnType<typeof fundingSource>,
  price: SupplierPrice,
  hotel: HotelResult,
): Promise<SupplierFunding> {
  const amount = price.baseAmount + price.taxAmount + price.feeAmount;
  assertMinorAmount(amount);
  const currency = price.currency;
  if (source.method !== 'credit') {
    if (source.method === 'stored-card' && !config.get('TBO_SAVED_CARD_VERIFIED', { infer: true }))
      throw fundingUnavailable();
    const options = hotel.CreditCardBillingOptions?.filter(
      (option) => option.Currency === currency,
    );
    const option = options?.[0];
    const fare = hotel.Rooms[0]?.TotalFare;
    const digits = money.digits(currency);
    const hasFractionalMinorUnits = (value: string | number) =>
      /[1-9]/.test((String(value).split('.')[1] ?? '').slice(digits));
    // No implicit FX, fractional-minor-unit rounding, or unverified convenience fee semantics.
    if (
      !option ||
      options?.length !== 1 ||
      amount === 0 ||
      fare === undefined ||
      hasFractionalMinorUnits(fare) ||
      hasFractionalMinorUnits(option.Amount) ||
      Number(option.ConvenienceCharges) !== 0 ||
      money.toMinorUnits(option.Amount, currency) !== amount
    )
      throw fundingUnavailable();
    // Preflight without requesting the PAN or CVC, before customer checkout.
    const { body } = await readAgencyCard(config, currency, []);
    if (source.method === 'virtual-card' && !billing.safeParse(body).success)
      throw fundingUnavailable();
  }
  return { ...source, currency, amount, feeAmount: 0 };
}

/** Only called inside the one Book attempt. No expanded data crosses the supplier boundary. */
export async function bookPayment(
  config: Config,
  funding: SupplierFunding | undefined,
  digits: number,
) {
  if (!funding || funding.method === 'credit') return { PaymentMode: paymentMode.credit };
  const saved = funding.method === 'stored-card';
  if (saved && !config.get('TBO_SAVED_CARD_VERIFIED', { infer: true })) throw fundingUnavailable();
  const { body, card } = await readAgencyCard(
    config,
    funding.currency,
    saved ? ['cvc'] : ['number', 'cvc'],
  );
  if (saved) {
    const details = verification.safeParse(body);
    if (!details.success) throw fundingUnavailable();
    return {
      PaymentMode: paymentMode['stored-card'],
      PaymentInfo: { CvvNumber: details.data.cvc },
    };
  }
  const details = fullCard.safeParse(body);
  const holder = billing.safeParse(body);
  if (!details.success || !holder.success) throw fundingUnavailable();
  const {
    individual,
    billing: { address },
  } = holder.data.cardholder;
  return {
    PaymentMode: paymentMode['virtual-card'],
    PaymentInfo: {
      CvvNumber: details.data.cvc,
      CardNumber: details.data.number,
      CardExpirationMonth: String(card.exp_month).padStart(2, '0'),
      CardExpirationYear: String(card.exp_year),
      CardHolderFirstName: individual.first_name,
      CardHolderLastName: individual.last_name,
      BillingAmount: funding.amount / 10 ** digits,
      BillingCurrency: funding.currency,
      CardHolderAddress: {
        AddressLine1: address.line1,
        AddressLine2: address.line2 ?? '',
        City: address.city,
        PostalCode: address.postal_code,
        CountryCode: address.country,
      },
    },
  };
}
