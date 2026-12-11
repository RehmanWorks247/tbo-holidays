import { z } from 'zod';

import { isoCurrencyMinorUnits } from './iso-currency-minor-units';

/** Supplier charges can use a currency other than the booking currency. */
export function currencyMinorDigits(currency: string): number | undefined {
  return Object.hasOwn(isoCurrencyMinorUnits, currency)
    ? isoCurrencyMinorUnits[currency]
    : undefined;
}

export function formatMinorAmount(
  amount: number,
  currency: string,
  locale: string,
  display: 'symbol' | 'code' = 'symbol',
): string {
  const digits = currencyMinorDigits(currency);
  if (digits === undefined)
    return `${new Intl.NumberFormat(locale).format(amount)} minor units ${currency}`;
  const major = amount / 10 ** digits;
  if (display === 'code') return `${currency} ${major.toFixed(digits)}`;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(major);
}

export const currencySchema = z.enum(['USD', 'EUR', 'GBP', 'AED', 'PKR', 'INR']);
export const supplierCurrencyMismatchDetailsSchema = z.object({
  availableCurrency: currencySchema,
});
export const amountSchema = z.number().int().min(0).max(2_000_000_000);
export const priceBreakdownSchema = z.object({
  currency: currencySchema,
  baseAmount: amountSchema,
  taxAmount: amountSchema,
  feeAmount: amountSchema,
  markupAmount: amountSchema,
  discountAmount: amountSchema,
  totalAmount: amountSchema,
});
export type PriceBreakdown = z.infer<typeof priceBreakdownSchema>;
export const apiErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
  requestId: z.string().optional(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
export interface ApiResponse<T> {
  data: T;
  requestId: string;
}
export const apiResponseSchema = <T extends z.ZodType>(schema: T) =>
  z.object({ data: schema, requestId: z.string() });
