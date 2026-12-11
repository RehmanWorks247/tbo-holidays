'use client';

import { useAuth } from '@clerk/nextjs';
import {
  type AdminPackageOffer,
  currencyMinorDigits,
  currencySchema,
  enquiryPageSize,
  formatMinorAmount,
  type HolidayEnquiry,
  type PackageOfferOutcome,
  type PackageOfferQuote,
  packageOfferQuoteSchema,
  type PackageRefundApproval,
  packageRefundApprovalSchema,
} from '@hotel/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAccount } from '@/features/account/queries/use-account';
import { requireSessionToken } from '@/services/api/api-client';
import { packageOffersApi } from '@/services/api/package-offers.api';

import { ItinerarySummary } from './itinerary-summary';
import { PackageDocuments } from './package-documents';
import { PackageOfferTerms, PackagePaymentSummary, packageTitle } from './package-offers';

function field(form: FormData, name: string) {
  return String(form.get(name) ?? '').trim();
}

export function packageMinorAmount(value: string, currency: string) {
  const digits = currencyMinorDigits(currency);
  if (digits === undefined || !/^\d+(?:\.\d+)?$/.test(value)) return undefined;
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > digits) return undefined;
  const amount = Number(whole + fraction.padEnd(digits, '0'));
  return Number.isSafeInteger(amount) ? amount : undefined;
}

function OfferEditor({
  enquiry,
  offer,
  onSaved,
}: {
  enquiry: HolidayEnquiry;
  offer: AdminPackageOffer | null;
  onSaved: () => void;
}) {
  const { getToken } = useAuth();
  const [invalid, setInvalid] = useState('');
  const save = useMutation({
    mutationFn: async (body: PackageOfferQuote) =>
      packageOffersApi.quote(enquiry.id, body, await requireSessionToken(getToken)),
    onSuccess: onSaved,
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const currency = field(form, 'currency');
    const expiry = new Date(field(form, 'expiresAt'));
    if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now()) {
      setInvalid('Select a future expiry in your local time.');
      return;
    }
    const parsed = packageOfferQuoteSchema.safeParse({
      supplierReference: field(form, 'reference'),
      netAmount: packageMinorAmount(field(form, 'net'), currency),
      markupAmount: packageMinorAmount(field(form, 'markup'), currency),
      includesFlights: field(form, 'flights') === 'included',
      currency,
      inclusions: field(form, 'inclusions'),
      exclusions: field(form, 'exclusions'),
      cancellationTerms: field(form, 'terms'),
      expiresAt: expiry.toISOString(),
      verified: form.has('verified'),
      expectedVersion: offer?.version ?? 0,
    });
    if (!parsed.success) {
      setInvalid(
        'Check the amounts, references and package terms. Enter prices in the chosen currency.',
      );
      return;
    }
    setInvalid('');
    save.mutate(parsed.data);
  }
  return (
    <form className="space-y-4 py-4" onSubmit={submit}>
      <label className="field-label">
        Private TBO quote reference
        <Input name="reference" required maxLength={120} />
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="field-label">
          Quote currency
          <select
            className="w-full rounded-md border p-2"
            name="currency"
            defaultValue={offer?.currency ?? ''}
            required
          >
            <option disabled value="">
              Select quote currency
            </option>
            {currencySchema.options.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="field-label">
          Supplier net price for the group
          <Input name="net" required inputMode="decimal" placeholder="1250.00" />
        </label>
        <label className="field-label">
          Agency markup for the group
          <Input name="markup" required inputMode="decimal" placeholder="75.00" />
        </label>
      </div>
      <label className="field-label">
        Flight coverage
        <select className="w-full rounded-md border p-2" name="flights" required defaultValue="">
          <option disabled value="">
            Select coverage
          </option>
          <option value="included">Flights included</option>
          <option value="excluded">Flights excluded</option>
        </select>
      </label>
      {(
        [
          ['inclusions', 'Included in this package'],
          ['exclusions', 'Exclusions and local charges'],
          ['terms', 'Cancellation terms'],
        ] as const
      ).map(([name, label]) => (
        <div key={name}>
          <label className="field-label">
            {label}
            <textarea
              className="block w-full rounded-md border p-2"
              name={name}
              aria-describedby={name === 'inclusions' ? 'inclusions-' + enquiry.id : undefined}
              required
              maxLength={2000}
              rows={3}
            />
          </label>
          {name === 'inclusions' && (
            <p id={'inclusions-' + enquiry.id} className="mt-1 text-sm text-muted-foreground">
              Enter the quoted travel dates, party, rooms and board. If flights are included, list
              the routes, times and baggage allowance.
            </p>
          )}
        </div>
      ))}
      <label className="field-label">
        Offer expiry in your local time
        <Input type="datetime-local" required name="expiresAt" />
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" name="verified" required className="mt-1" />I checked the complete
        package, price, inclusions, terms and validity in the agency’s TBO account.
      </label>
      <Button disabled={save.isPending} type="submit">
        {offer ? 'Publish replacement offer' : 'Publish package offer'}
      </Button>
      {invalid && <p role="alert">{invalid}</p>}
      {save.error && <RequestError error={save.error} />}
    </form>
  );
}

function SupplierOutcome({ offer, onSaved }: { offer: AdminPackageOffer; onSaved: () => void }) {
  const { getToken } = useAuth();
  const [status, setStatus] = useState<'confirmed' | 'unavailable'>('confirmed');
  const save = useMutation({
    mutationFn: async (body: PackageOfferOutcome) =>
      packageOffersApi.outcome(offer.id, body, await requireSessionToken(getToken)),
    onSuccess: onSaved,
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const customerReference = field(data, 'customerReference');
    save.mutate(
      status === 'unavailable'
        ? { status, reason: field(data, 'reason') }
        : {
            status,
            verified: true,
            confirmationReference: field(data, 'confirmationReference'),
            ...(customerReference ? { customerReference } : {}),
          },
    );
  }
  return (
    <form onSubmit={submit} className="space-y-4 border-t pt-4">
      <label className="field-label">
        TBO reservation outcome
        <select
          className="w-full rounded-md border p-2"
          value={status}
          onChange={(e) => setStatus(e.target.value === 'confirmed' ? 'confirmed' : 'unavailable')}
        >
          <option value="confirmed">Full package confirmed</option>
          <option value="unavailable">Unavailable</option>
        </select>
      </label>
      {status === 'confirmed' ? (
        <>
          <label className="field-label">
            Private TBO booking confirmation
            <Input required maxLength={120} name="confirmationReference" />
          </label>
          <label className="field-label">
            Reference to share with the traveller (optional)
            <Input maxLength={120} name="customerReference" />
          </label>
          <label className="flex items-start gap-2">
            <input className="mt-1" type="checkbox" required />I verified that TBO confirmed every
            included component at the accepted price and terms.
          </label>
        </>
      ) : (
        <label className="field-label">
          Reason to share with the traveller
          <textarea
            className="block w-full rounded-md border p-2"
            name="reason"
            required
            rows={3}
            maxLength={2000}
          />
        </label>
      )}
      <Button type="submit" disabled={save.isPending}>
        Record supplier outcome
      </Button>
      {save.error && <RequestError error={save.error} />}
    </form>
  );
}

function StaffBookingContact({ offerId }: { offerId: string }) {
  const { getToken } = useAuth();
  const contact = useMutation({
    mutationFn: async () => packageOffersApi.contact(offerId, await requireSessionToken(getToken)),
    gcTime: 0,
  });
  return (
    <div className="space-y-2">
      {contact.data ? (
        <>
          <p>Booking contact · {contact.data.contactEmail}</p>
          <Button variant="outline" onClick={() => contact.reset()}>
            Hide booking contact
          </Button>
        </>
      ) : (
        <Button variant="outline" disabled={contact.isPending} onClick={() => contact.mutate()}>
          Show booking contact
        </Button>
      )}
      {contact.error && <RequestError error={contact.error} />}
    </div>
  );
}

function PackageSettlement({ offer }: { offer: AdminPackageOffer }) {
  const { getToken, userId } = useAuth();
  const [invalid, setInvalid] = useState('');
  const finance = useQuery({
    queryKey: ['admin-package-payment', userId, offer.id],
    queryFn: async ({ signal }) =>
      packageOffersApi.adminStatus(offer.id, await requireSessionToken(getToken), signal),
    refetchInterval: 30000,
  });
  const approve = useMutation({
    mutationFn: async (body: PackageRefundApproval) =>
      packageOffersApi.refund(offer.id, body, await requireSessionToken(getToken)),
    onSuccess: () => void finance.refetch(),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const parsed = packageRefundApprovalSchema.safeParse({
      confirmationReference: field(data, 'confirmation'),
      supplierSettlementReference: field(data, 'settlement'),
      amount: packageMinorAmount(field(data, 'amount'), offer.currency),
      currency: offer.currency,
      verifiedSupplierSettlement: data.has('verified'),
    });
    if (
      !finance.data ||
      !parsed.success ||
      parsed.data.amount > finance.data.paidAmount - finance.data.refundedAmount
    ) {
      setInvalid(
        'Enter a valid customer refund within the amount paid and verify the supplier settlement.',
      );
      return;
    }
    setInvalid('');
    approve.mutate(parsed.data);
  }
  return (
    <div className="space-y-3 border-t pt-3">
      <h3 className="font-semibold">Customer payment and refund</h3>
      {finance.isPending && <p>Checking payment…</p>}
      {finance.error && <RequestError error={finance.error} />}
      {finance.data && <PackagePaymentSummary data={finance.data} />}
      {finance.data?.paymentStatus === 'PAYMENT_SUCCEEDED' && finance.data.paidAmount > 0 && (
        <details>
          <summary className="cursor-pointer font-semibold">
            Approve a verified final refund
          </summary>
          <form onSubmit={submit} className="space-y-3 py-3">
            <label className="field-label">
              Original private TBO booking confirmation
              <Input name="confirmation" required maxLength={120} />
            </label>
            <label className="field-label">
              Verified TBO cancellation or settlement reference
              <Input name="settlement" required maxLength={120} />
            </label>
            <label className="field-label">
              Final customer refund ({offer.currency})
              <Input inputMode="decimal" name="amount" required />
            </label>
            <label className="flex items-start gap-2">
              <input required name="verified" type="checkbox" className="mt-1" />I verified the
              final supplier settlement and the customer’s refund under the accepted terms.
            </label>
            <Button disabled={approve.isPending} type="submit">
              Approve customer refund
            </Button>
            {invalid && <p role="alert">{invalid}</p>}
            {approve.error && <RequestError error={approve.error} />}
          </form>
        </details>
      )}
    </div>
  );
}

export function AdminPackageOffers() {
  const { getToken, userId } = useAuth();
  const account = useAccount();
  const client = useQueryClient();
  const [view, setView] = useState<'all' | 'requested'>('all');
  const [page, setPage] = useState(1);
  const allowed = account.data?.role === 'ADMIN';
  const entries = useQuery({
    queryKey: ['admin-package-offers', userId, view, page],
    enabled: allowed,
    queryFn: async ({ signal }) =>
      packageOffersApi.queue(await requireSessionToken(getToken), page, view, signal),
    refetchInterval: 60000,
  });
  const refresh = () =>
    void client.invalidateQueries({ queryKey: ['admin-package-offers', userId] });
  if (account.error) return <RequestError error={account.error} />;
  if (account.isPending) return <p role="status">Checking staff access…</p>;
  if (!allowed) return <p>Staff access is required to manage package offers.</p>;
  return (
    <div lang="en" className="mx-auto max-w-4xl space-y-5">
      <Link className="underline" href="/admin">
        Back to operations
      </Link>
      <h1 className="text-3xl font-bold">TBO package offers</h1>
      <label className="field-label">
        Show enquiries
        <select
          value={view}
          className="rounded-md border p-2"
          onChange={(e) => {
            setView(e.target.value === 'requested' ? 'requested' : 'all');
            setPage(1);
          }}
        >
          <option value="all">All enquiries</option>
          <option value="requested">Awaiting a supplier reservation</option>
        </select>
      </label>
      {entries.isPending && <p role="status">Loading package enquiries…</p>}
      {entries.error && <RequestError error={entries.error} />}
      {entries.data?.total === 0 && <p>No package enquiries in this view.</p>}
      {entries.data?.items.map(({ enquiry, offer }) => (
        <Card key={enquiry.id} className="space-y-4">
          <h2 className="text-xl font-semibold">{packageTitle(enquiry)}</h2>
          <p>Enquiry {enquiry.id}</p>
          <details>
            <summary className="cursor-pointer font-semibold">
              Traveller’s requested itinerary
            </summary>
            <ItinerarySummary plan={enquiry.plan} />
          </details>
          {offer && (
            <>
              <p className="font-semibold">
                Offer {offer.version} · {offer.status}
              </p>
              <PackageOfferTerms offer={offer} />
              <p>Private TBO quote reference · {offer.supplierReference}</p>
              <p>
                Supplier net · {formatMinorAmount(offer.netAmount, offer.currency, 'en-GB', 'code')}{' '}
                · Agency markup ·{' '}
                {formatMinorAmount(offer.markupAmount, offer.currency, 'en-GB', 'code')}
              </p>
              {offer.confirmationReference && (
                <p>Private TBO booking confirmation · {offer.confirmationReference}</p>
              )}
              {offer.customerReference && <p>Traveller reference · {offer.customerReference}</p>}
              {offer.unavailableReason && <p>{offer.unavailableReason}</p>}
            </>
          )}
          {(!offer || offer.status === 'offered' || offer.status === 'unavailable') && (
            <details key={offer?.id ?? 'new'}>
              <summary className="cursor-pointer font-semibold">
                {offer ? 'Prepare a replacement offer' : 'Prepare a TBO package offer'}
              </summary>
              <OfferEditor enquiry={enquiry} offer={offer} onSaved={refresh} />
            </details>
          )}
          {(offer?.status === 'requested' || offer?.status === 'confirmed') && (
            <StaffBookingContact offerId={offer.id} />
          )}
          {offer?.status === 'confirmed' && (
            <>
              <PackageSettlement offer={offer} />
              <PackageDocuments offer={offer} staff />
            </>
          )}
          {offer?.status === 'requested' && <SupplierOutcome offer={offer} onSaved={refresh} />}
        </Card>
      ))}
      {entries.data && entries.data.total > enquiryPageSize && (
        <nav className="flex items-center gap-3" aria-label="Package queue pages">
          <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span>Page {page}</span>
          <Button
            variant="outline"
            disabled={page * enquiryPageSize >= entries.data.total}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}
