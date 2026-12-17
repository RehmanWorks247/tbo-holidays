import { currencyMinorDigits } from '@hotel/contracts';
import { Injectable } from '@nestjs/common';

import { DomainError } from '../../common/errors/domain-error';

/** Aligned with PostgreSQL Int columns; prevents overflows before persistence. */
export const MAX_AMOUNT = 2_000_000_000;

export function assertMinorAmount(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_AMOUNT) {
    throw new DomainError('INVALID_MONEY', 'The amount is outside the supported range.', 422);
  }
}

export function averagePerTraveller(total: number, travellers: number): number {
  assertMinorAmount(total);
  // Integer division, rounded half up to the nearest minor unit.
  return Math.floor((total + Math.floor(travellers / 2)) / travellers);
}

@Injectable()
export class CurrencyService {
  /** No implicit conversion. An FX integration must supply a separately stored rate. */
  digits(currency: string): number {
    const digits = currencyMinorDigits(currency);
    if (digits === undefined) {
      throw new DomainError('UNSUPPORTED_CURRENCY', 'The currency is not supported.', 422);
    }
    return digits;
  }

  toMinorUnits(
    value: string | number,
    currency: string,
    rounding: 'half-up' | 'up' = 'half-up',
  ): number {
    const digits = this.digits(currency);
    const match = /^(\d+)(?:\.(\d+))?$/.exec(String(value));
    if (!match?.[1]) {
      throw new DomainError('INVALID_MONEY', 'The supplier returned an invalid amount.', 502);
    }
    const fraction = match[2] ?? '';
    const factor = 10n ** BigInt(digits);
    const roundUp =
      rounding === 'up'
        ? /[1-9]/.test(fraction.slice(digits))
        : Number(fraction[digits] ?? '0') >= 5;
    const rounded =
      BigInt(match[1]) * factor +
      BigInt(fraction.padEnd(digits, '0').slice(0, digits) || '0') +
      (roundUp ? 1n : 0n);
    const amount = Number(rounded);
    assertMinorAmount(amount);
    return amount;
  }
}
