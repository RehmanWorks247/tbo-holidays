'use client';

import type { PaymentMethodsResponse } from '@hotel/contracts';
import { CreditCard, LockKeyhole, Wallet } from 'lucide-react';

export function PaymentMethods({ data }: { data?: PaymentMethodsResponse }) {
  if (!data)
    return (
      <p role="status" className="text-sm text-muted-foreground" lang="en">
        Checking payment options…
      </p>
    );
  if (!data.checkoutAvailable)
    return (
      <div className="rounded-xl border bg-muted p-5" role="status" lang="en">
        <h3 className="font-semibold">Online payment is not available yet</h3>
        <p className="mt-2 text-sm text-muted-foreground">
          You can review your stay here. Payment will become available when the booking service is
          ready.
        </p>
      </div>
    );
  return (
    <section className="space-y-4 rounded-xl border p-5" lang="en" aria-label="Payment options">
      <div className="flex items-center gap-2">
        <LockKeyhole size={20} className="text-primary" />
        <h3 className="text-lg font-semibold">A secure way to pay</h3>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {data.methods.map((method) => (
          <div key={method.id} className="rounded-lg border bg-muted p-4">
            {method.id === 'card' ? <CreditCard size={24} /> : <Wallet size={24} />}
            <p className="mt-3 font-semibold">{method.label}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {method.installments ? 'Pay over time, if eligible' : 'Pay securely at checkout'}
            </p>
          </div>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        Choose from eligible methods on the secure payment page. Available options depend on your
        country, currency and purchase.
      </p>
      {data.methods.some((method) => method.installments) ? (
        <p className="text-sm text-muted-foreground">
          Klarna approval and repayment terms are provided by Klarna. Your booking can proceed after
          full payment is confirmed to us; you manage repayments with Klarna.
        </p>
      ) : null}
      <p className="text-sm">
        Payment alone does not confirm your hotel. We’ll show your final booking status after the
        hotel responds.
      </p>
    </section>
  );
}
