import { describe, expect, it } from 'vitest';

import { assertBookingSupplierEnvironment } from './booking-snapshots';

describe('hotel supplier environment', () => {
  it.each([
    [{ supplierEnvironment: 'staging' }, 'staging', true],
    [{ supplierEnvironment: 'production' }, 'production', true],
    [{ supplierEnvironment: 'staging' }, 'production', false],
    [{ supplierEnvironment: 'production' }, 'staging', false],
    [{}, 'staging', true],
    [{}, 'production', false],
    [{}, undefined, false],
    [{ supplierEnvironment: 'staging' }, undefined, false],
    [{ supplierEnvironment: 'other' }, 'production', false],
    [[], 'staging', false],
  ] as const)(
    'validates a TBO quote snapshot against the active account',
    (supplierMetadata, active, allowed) => {
      const authorize = () =>
        assertBookingSupplierEnvironment({ supplier: 'TBO', quote: { supplierMetadata } }, active);
      if (allowed) expect(authorize).not.toThrow();
      else
        expect(authorize).toThrow(
          expect.objectContaining({ code: 'SUPPLIER_ENVIRONMENT_MISMATCH' }),
        );
    },
  );

  it('leaves other suppliers to their own provider gates', () => {
    expect(() =>
      assertBookingSupplierEnvironment(
        { supplier: 'test-only', quote: { supplierMetadata: {} } },
        undefined,
      ),
    ).not.toThrow();
  });
});
