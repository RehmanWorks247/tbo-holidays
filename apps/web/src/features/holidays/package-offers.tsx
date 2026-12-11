'use client';

import { useAuth } from '@clerk/nextjs';
import {
  enquiryPageSize,
  formatMinorAmount,
  type HolidayEnquiry,
  type PackageOffer,
  type PackagePaymentStatus,
} from '@hotel/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { AccountNavigation } from '@/features/account/components/account-navigation';
import { BookingRequests } from '@/features/booking/components/booking-requests';
import { validateCheckoutRedirect } from '@/features/checkout/utils/idempotency-key';
import { formatDateTime } from '@/lib/format-date';
import { formatMoney } from '@/lib/format-money';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { requireSessionToken } from '@/services/api/api-client';
import { packageOffersApi } from '@/services/api/package-offers.api';

import { travelDate } from './itinerary';
import { ItinerarySummary } from './itinerary-summary';
import { PackageDocuments } from './package-documents';

export function packageTitle(enquiry: HolidayEnquiry) {
  return enquiry.plan.stops.map((stop) => stop.city).join(' and ');
}
const statusText: Record<PackageOffer['status'], string> = {
  offered: 'Offer ready to review',
  requested: 'Booking requested',
  confirmed: 'Supplier booking confirmed',
  unavailable: 'Package unavailable',
  superseded: 'Offer replaced',
};

export function PackageOfferTerms({ offer }: { offer: PackageOffer }) {
  const { locale } = useSitePreferences();
  return (
    <div className="space-y-4">
      {offer.supplierEnvironment === 'staging' && (
        <p className="font-semibold">Test package offer</p>
      )}
      <h3 className="text-2xl font-bold">
        {formatMoney(offer, locale)} <span className="text-base font-medium">for your group</span>
      </h3>
      <p className="font-semibold">
        {offer.includesFlights ? 'Flights included' : 'Flights excluded'}
      </p>
      <dl className="space-y-3">
        {[
          ['Included in this package', offer.inclusions],
          ['Exclusions and local charges', offer.exclusions],
          ['Cancellation terms', offer.cancellationTerms],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="font-semibold">{label}</dt>
            <dd className="whitespace-pre-line">{value}</dd>
          </div>
        ))}
      </dl>
      {offer.status === 'offered' && (
        <p>Offer expires {formatDateTime(offer.expiresAt, locale)}.</p>
      )}
    </div>
  );
}

export function PackageOffers() {
  const { getToken, userId } = useAuth();
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ['package-offers', userId, page],
    enabled: Boolean(userId),
    queryFn: async ({ signal }) =>
      packageOffersApi.list(await requireSessionToken(getToken), page, signal),
  });
  return (
    <div lang="en" className="space-y-5">
      <AccountNavigation />
      <h1 className="text-3xl font-bold">My package offers</h1>
      {list.isPending && <p role="status">Loading your offers…</p>}
      {list.error && <RequestError error={list.error} />}
      {list.data?.total === 0 && (
        <p>
          You can{' '}
          <Link className="underline" href="/holidays?planner=1">
            send an itinerary to the travel team
          </Link>{' '}
          to request a package offer.
        </p>
      )}
      {list.data?.items.map(({ enquiry, offer }) => (
        <Card key={enquiry.id} className="space-y-2">
          <h2 className="text-xl font-semibold">{packageTitle(enquiry)}</h2>
          <p>Departing {travelDate(enquiry.plan.departure)}</p>
          {offer ? (
            <>
              <p>{statusText[offer.status]}</p>
              <Link className="font-semibold underline" href={'/account/packages/' + offer.id}>
                View package offer
              </Link>
            </>
          ) : (
            <p>Awaiting an offer from the travel team</p>
          )}
        </Card>
      ))}
      {list.data && list.data.total > enquiryPageSize && (
        <nav className="flex items-center gap-3" aria-label="Package offer pages">
          <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span>Page {page}</span>
          <Button
            variant="outline"
            disabled={page * enquiryPageSize >= list.data.total}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}

function RequestPackage({
  offer,
  onRequested,
}: {
  offer: PackageOffer;
  onRequested: (next: PackageOffer) => void;
}) {
  const { getToken } = useAuth();
  const [accepted, setAccepted] = useState(false);
  const [email, setEmail] = useState('');
  const [expired, setExpired] = useState(() => Date.parse(offer.expiresAt) <= Date.now());
  useEffect(() => {
    const expires = Date.parse(offer.expiresAt);
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const remaining = expires - Date.now();
      setExpired(remaining <= 0);
      if (remaining > 0) timer = setTimeout(check, Math.min(remaining, 2147483647));
    };
    check();
    return () => clearTimeout(timer);
  }, [offer.expiresAt]);
  const request = useMutation({
    mutationFn: async () =>
      packageOffersApi.request(
        offer.id,
        offer.version,
        email.trim(),
        await requireSessionToken(getToken),
      ),
    onSuccess: onRequested,
  });
  if (expired)
    return <p role="status">This offer has expired. The travel team can prepare a fresh quote.</p>;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (accepted) request.mutate();
      }}
    >
      <label className="grid gap-1">
        Email for booking updates
        <Input
          type="email"
          required
          maxLength={254}
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <label className="flex items-start gap-2">
        <input
          className="mt-1"
          type="checkbox"
          required
          checked={accepted}
          onChange={(e) => setAccepted(e.target.checked)}
        />
        I accept this package price, inclusions, exclusions and cancellation terms.
      </label>
      <Button type="submit" disabled={!accepted || request.isPending}>
        Request booking
      </Button>
      <p className="text-sm">
        The travel team will confirm the reservation with the supplier. Sending this request takes
        no payment.
      </p>
      {request.error && <RequestError error={request.error} />}
    </form>
  );
}

export function PackageOfferDetails({ id }: { id: string }) {
  const client = useQueryClient();
  const { userId, getToken } = useAuth();
  const entry = useQuery({
    queryKey: ['package-offer', userId, id],
    enabled: Boolean(userId),
    queryFn: async ({ signal }) =>
      packageOffersApi.get(id, await requireSessionToken(getToken), signal),
    refetchInterval: 30000,
  });
  const row = entry.data;
  return (
    <div lang="en" className="mx-auto max-w-4xl space-y-5">
      <AccountNavigation />
      <Link className="underline" href="/account/packages">
        Back to my package offers
      </Link>
      {entry.isPending && <p role="status">Loading your package…</p>}
      {entry.error && <RequestError error={entry.error} />}
      {row && (
        <>
          <h1 className="text-3xl font-bold">{packageTitle(row.enquiry)} package</h1>
          <Card className="space-y-4">
            <p className="font-semibold">{statusText[row.offer.status]}</p>
            <PackageOfferTerms offer={row.offer} />
            {row.offer.status === 'offered' && (
              <RequestPackage
                key={row.offer.id}
                offer={row.offer}
                onRequested={(offer) => {
                  client.setQueryData(['package-offer', userId, id], { ...row, offer });
                  void client.invalidateQueries({ queryKey: ['package-offers', userId] });
                }}
              />
            )}
            {row.offer.status === 'requested' && (
              <p>
                The travel team is checking the reservation with TBO. You can return here for
                confirmation.
              </p>
            )}
            {row.offer.unavailableReason && <p>{row.offer.unavailableReason}</p>}
            {row.offer.status === 'confirmed' && (
              <>
                <p>Booking reference · {row.offer.customerReference ?? row.offer.id}</p>
                <PackagePayment offer={row.offer} />
                <Button
                  type="button"
                  variant="outline"
                  className="print:hidden"
                  onClick={() => window.print()}
                >
                  Print package confirmation
                </Button>
              </>
            )}
          </Card>
          {row.offer.status === 'confirmed' && <PackageDocuments offer={row.offer} />}
          {row.offer.status === 'confirmed' && (
            <div className="print:hidden">
              <BookingRequests target={{ product: 'package', bookingId: row.offer.id }} />
            </div>
          )}
          <details className="rounded-xl border p-5 print:hidden">
            <summary className="cursor-pointer font-semibold">
              Your original itinerary request
            </summary>
            <ItinerarySummary plan={row.enquiry.plan} />
          </details>
        </>
      )}
    </div>
  );
}

export function PackagePaymentSummary({ data }: { data: PackagePaymentStatus }) {
  const { locale } = useSitePreferences();
  const labels: Record<PackagePaymentStatus['paymentStatus'], string> = {
    PAYMENT_PENDING: data.checkoutStarted ? 'Awaiting payment confirmation' : 'Awaiting payment',
    PAYMENT_SUCCEEDED: 'Payment received',
    PAYMENT_FAILED: 'Payment failed',
    REFUND_PENDING: 'Refund in progress',
    REFUNDED:
      data.refundedAmount === data.paidAmount
        ? 'Full refund processed'
        : 'Partial refund processed',
  };
  return (
    <div className="space-y-1" role="status">
      <p className="font-semibold">{labels[data.paymentStatus]}</p>
      {data.paidAmount > 0 && (
        <p>Amount received · {formatMinorAmount(data.paidAmount, data.currency, locale)}</p>
      )}
      {data.refundedAmount > 0 && (
        <p>Amount refunded · {formatMinorAmount(data.refundedAmount, data.currency, locale)}</p>
      )}
      {data.paymentReviewRequired && <p>The travel team is checking the original payment.</p>}
      {data.refundReviewRequired && <p>The travel team is checking the refund.</p>}
      {data.paymentStatus === 'PAYMENT_FAILED' && (
        <p>Contact the travel team about the outstanding balance on this confirmed package.</p>
      )}
    </div>
  );
}

function PackagePayment({ offer }: { offer: PackageOffer }) {
  const { userId, getToken } = useAuth();
  const { locale } = useSitePreferences();
  const status = useQuery({
    queryKey: ['package-payment-status', userId, offer.id],
    queryFn: async ({ signal }) =>
      packageOffersApi.status(offer.id, await requireSessionToken(getToken), signal),
    refetchInterval: 15000,
  });
  const canCheck = Boolean(
    status.data?.paymentStatus === 'PAYMENT_PENDING' &&
    !status.data.paymentReviewRequired &&
    !status.data.refundReviewRequired &&
    status.data.paidAmount === 0,
  );
  const methods = useQuery({
    queryKey: ['package-payment-methods', userId, offer.id],
    enabled: canCheck,
    queryFn: async ({ signal }) =>
      packageOffersApi.methods(offer.id, await requireSessionToken(getToken), signal),
  });
  const pay = useMutation({
    mutationFn: async () =>
      packageOffersApi.checkout(offer.id, offer.id, await requireSessionToken(getToken)),
    onSuccess: (result) => {
      if (result.redirectUrl) window.location.assign(validateCheckoutRedirect(result.redirectUrl));
      else void status.refetch();
    },
  });
  return (
    <div className="space-y-3 border-t pt-4">
      <h3 className="font-semibold">Payment</h3>
      {status.isPending && <p>Checking your payment…</p>}
      {status.error && <RequestError error={status.error} />}
      {status.data && <PackagePaymentSummary data={status.data} />}
      {canCheck && (
        <>
          {methods.isPending && <p>Checking payment options…</p>}
          {methods.error && <RequestError error={methods.error} />}
          {methods.data?.checkoutAvailable ? (
            <Button onClick={() => pay.mutate()} disabled={pay.isPending}>
              Pay {formatMoney(offer, locale)}
            </Button>
          ) : (
            methods.data && <p>Online checkout is unavailable for this offer.</p>
          )}
        </>
      )}
      {pay.error && <RequestError error={pay.error} />}
    </div>
  );
}
