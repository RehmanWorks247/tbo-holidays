'use client';

import { useAuth } from '@clerk/nextjs';
import {
  type AdminOperationsResponse,
  confirmFlightCancellationSchema,
  formatMinorAmount,
} from '@hotel/contracts';
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { adminApi } from '@/services/api/admin.api';
import { requireSessionToken } from '@/services/api/api-client';

import { FlightError } from './flight-error';
import styles from './flights.module.css';

export function FlightAdminCancellation({
  item,
  onSaved,
}: {
  item: AdminOperationsResponse['flightCancellations'][number];
  onSaved: () => Promise<void>;
}) {
  const { getToken } = useAuth();
  const [error, setError] = useState('');
  const claim = useMutation({
    mutationFn: async () =>
      adminApi.claimFlightCancellation(item.id, await requireSessionToken(getToken)),
    onSuccess: onSaved,
  });
  const confirm = useMutation({
    mutationFn: async (body: ReturnType<typeof confirmFlightCancellationSchema.parse>) =>
      adminApi.confirmFlightCancellation(item.id, body, await requireSessionToken(getToken)),
    onSuccess: onSaved,
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const result = confirmFlightCancellationSchema.safeParse({
      quoteId: item.quoteId,
      pnr: data.get('pnr'),
      currency: item.currency,
      penaltyAmount: Number(data.get('amount')),
      supplierReference: data.get('reference'),
      ...(item.automatedRefund ? { supplierCreditAmount: Number(data.get('credit')) } : {}),
    });
    if (
      !result.success ||
      result.data.penaltyAmount !== item.penaltyAmount ||
      result.data.pnr !== item.pnr ||
      (item.automatedRefund &&
        (!item.supplierRefundQuote ||
          result.data.supplierCreditAmount !== item.supplierRefundQuote.creditAmount)) ||
      data.get('verified') !== 'on'
    ) {
      setError(
        'The supplier reference, PNR, currency and final penalty must match this accepted case.',
      );
      return;
    }
    setError('');
    confirm.mutate(result.data);
  }
  return (
    <div className={styles.section}>
      {item.penaltyAmount !== undefined && (
        <p>
          Accepted or quoted charge ·{' '}
          {formatMinorAmount(item.penaltyAmount, item.currency, 'en-GB', 'code')}
        </p>
      )}
      {item.automatedRefund && (
        <p>
          Automatic supplier refund · Reconcile the original refund request and verify the final
          supplier credit before confirming settlement.
        </p>
      )}
      {item.supplierReceipt && (
        <dl className="grid gap-1 text-sm">
          <div>
            <dt>Supplier refund receipt</dt>
            <dd>{item.supplierReceipt.status}</dd>
          </div>
          {item.supplierReceipt.creditNote && (
            <div>
              <dt>Supplier credit note</dt>
              <dd>{item.supplierReceipt.creditNote}</dd>
            </div>
          )}
          {item.supplierReceipt.creditAmount !== undefined && item.supplierReceipt.currency && (
            <div>
              <dt>Supplier-reported credit</dt>
              <dd>
                {formatMinorAmount(
                  item.supplierReceipt.creditAmount,
                  item.supplierReceipt.currency,
                  'en-GB',
                  'code',
                )}
              </dd>
            </div>
          )}
        </dl>
      )}
      {item.canClaim && (
        <div>
          <Button onClick={() => claim.mutate()} disabled={claim.isPending}>
            {item.settlementOnly ? 'Claim settlement review' : 'Claim for supplier cancellation'}
          </Button>
        </div>
      )}
      {item.canConfirm && (
        <form className={styles.section} onSubmit={submit}>
          <p>
            {item.settlementOnly
              ? 'Use the original supplier transaction to verify the final cancellation and settlement amounts before authorizing the customer refund.'
              : 'Verify final cancellation of the original booking with the airline. Reconcile the exact charge before authorizing a refund.'}
          </p>
          <div className={styles.fields}>
            <label>
              Confirmed PNR
              <Input name="pnr" required maxLength={32} />
            </label>
            <label>
              Final charge ({item.currency}, minor units)
              <Input name="amount" inputMode="numeric" pattern="[0-9]+" required />
            </label>
            {item.automatedRefund && (
              <label>
                Verified final supplier credit (
                {item.supplierRefundQuote?.currency ?? item.currency}, minor units)
                <Input name="credit" inputMode="numeric" pattern="[0-9]+" required />
              </label>
            )}
            <label>
              Final supplier confirmation reference
              <Input name="reference" required maxLength={100} />
            </label>
          </div>
          <label>
            <input name="verified" required type="checkbox" /> I verified the airline cancelled this
            booking and the final charge matches the accepted quote.
          </label>
          {error && <p role="alert">{error}</p>}
          <div>
            <Button disabled={confirm.isPending}>Confirm verified cancellation</Button>
          </div>
        </form>
      )}
      {claim.error && <FlightError error={claim.error} />}
      {confirm.error && <FlightError error={confirm.error} />}
    </div>
  );
}
