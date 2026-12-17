'use client';

import { useAuth } from '@clerk/nextjs';
import {
  type AdminOperationsResponse,
  flightCancellationQuoteRequestSchema,
  formatMinorAmount,
} from '@hotel/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Clock, RefreshCw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useAccount } from '@/features/account/queries/use-account';
import { BookingRequests } from '@/features/booking/components/booking-requests';
import { FlightAdminCancellation } from '@/features/flights/flight-admin-cancellation';
import { PackageEnquiries } from '@/features/holidays/package-enquiries';
import { adminApi } from '@/services/api/admin.api';
import { requireSessionToken } from '@/services/api/api-client';

import { DealEmail } from './deal-email';

function CancellationQuote({
  item,
  onSaved,
  product = 'hotel',
  flight,
}: {
  item: Pick<
    AdminOperationsResponse['cancellations'][number],
    'bookingId' | 'currency' | 'totalAmount'
  >;
  product?: 'hotel' | 'flight';
  flight?: AdminOperationsResponse['flightCancellations'][number];
  onSaved: () => Promise<void>;
}) {
  const { getToken } = useAuth();
  const [penalty, setPenalty] = useState('');
  const [reference, setReference] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [selectedRefundQuote, setSelectedRefundQuote] = useState('');
  const supplierQuote = useMutation({
    mutationFn: async () =>
      adminApi.supplierRefundQuote(item.bookingId, await requireSessionToken(getToken)),
    onSuccess: onSaved,
  });
  const currentRefundQuote = flight?.supplierRefundQuote;
  const dispatchRefund = Boolean(
    flight?.supplierRefundAvailable &&
    currentRefundQuote &&
    selectedRefundQuote === currentRefundQuote.id,
  );
  const quote = useMutation({
    mutationFn: async () => {
      const request = flightCancellationQuoteRequestSchema.parse({
        ...(dispatchRefund && currentRefundQuote
          ? { supplierRefundQuoteId: currentRefundQuote.id }
          : {}),
        penaltyAmount: Number(penalty),
        currency: item.currency,
        expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        supplierReference: reference,
      });
      return adminApi.quote(item.bookingId, request, await requireSessionToken(getToken), product);
    },
    onSuccess: onSaved,
  });
  return (
    <form
      className="mt-4 space-y-4 rounded-xl border bg-muted p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const valid =
          /^\d+$/.test(penalty) &&
          Number.isSafeInteger(Number(penalty)) &&
          Number(penalty) <= item.totalAmount &&
          reference.trim().length > 0 &&
          confirmed;
        setInvalid(!valid);
        if (valid) quote.mutate();
      }}
    >
      <p className="text-sm">
        Enter a current cancellation quote verified with the supplier. The customer must accept it
        before cancellation is dispatched.
      </p>
      {flight?.supplierRefundAvailable && (
        <div className="space-y-3 rounded-lg border p-4">
          <Button
            type="button"
            variant="outline"
            disabled={supplierQuote.isPending || quote.isPending}
            onClick={() => supplierQuote.mutate()}
          >
            {supplierQuote.isPending
              ? 'Checking supplier credit…'
              : 'Check full-ticket refund credit'}
          </Button>
          {supplierQuote.error && <RequestError error={supplierQuote.error} />}
          {currentRefundQuote && (
            <>
              <p>
                Quoted supplier credit ·{' '}
                {formatMinorAmount(
                  currentRefundQuote.creditAmount,
                  currentRefundQuote.currency,
                  'en-GB',
                  'code',
                )}
              </p>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={dispatchRefund}
                  onChange={(event) =>
                    setSelectedRefundQuote(event.target.checked ? currentRefundQuote.id : '')
                  }
                />
                Request the quoted supplier refund automatically after customer acceptance.
              </label>
            </>
          )}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="field-label">
          Cancellation charge ({item.currency}, minor units)
          <Input
            inputMode="numeric"
            value={penalty}
            onChange={(event) => setPenalty(event.target.value)}
            required
            placeholder="e.g. 2500 = 25.00"
          />
        </label>
        <label className="field-label">
          Verified supplier quote reference
          <Input
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            required
            maxLength={100}
          />
        </label>
      </div>
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          className="size-5 shrink-0"
        />
        <span>
          I verified this penalty for the original booking. This quote remains valid for the next 10
          minutes.
        </span>
      </label>
      <Button type="submit" disabled={quote.isPending || supplierQuote.isPending}>
        {quote.isPending ? 'Saving…' : 'Offer quote to customer'}
      </Button>
      {invalid ? (
        <p role="alert" className="text-sm text-destructive">
          Enter a valid charge no greater than the booking total, a supplier reference, and confirm
          verification.
        </p>
      ) : null}
      {quote.error ? <RequestError error={quote.error} /> : null}
      {quote.isSuccess ? (
        <p role="status" className="text-sm">
          The cancellation quote is ready for customer review.
        </p>
      ) : null}
    </form>
  );
}

export function AdminOperations() {
  const account = useAccount();
  const { userId, getToken } = useAuth();
  const client = useQueryClient();
  const [settlementPage, setSettlementPage] = useState(1);
  const [emailPage, setEmailPage] = useState(1);
  const allowed = account.data?.role === 'ADMIN';
  const operations = useQuery({
    queryKey: ['admin-operations', userId, settlementPage, emailPage],
    queryFn: async ({ signal }) =>
      adminApi.operations(await requireSessionToken(getToken), signal, settlementPage, emailPage),
    enabled: allowed,
    refetchInterval: 30_000,
  });
  const catalog = useQuery({
    queryKey: ['admin-catalog', userId],
    queryFn: async ({ signal }) => adminApi.catalog(await requireSessionToken(getToken), signal),
    enabled: allowed,
    refetchInterval: 30_000,
  });
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ['admin-operations', userId] }),
      client.invalidateQueries({ queryKey: ['admin-catalog', userId] }),
      client.invalidateQueries({ queryKey: ['booking'] }),
    ]);
  };
  const retry = useMutation({
    mutationFn: async (id: string) => adminApi.retry(id, await requireSessionToken(getToken)),
    onSuccess: refresh,
  });
  const retryCatalog = useMutation({
    mutationFn: async () => adminApi.retryCatalog(await requireSessionToken(getToken)),
    onSuccess: refresh,
  });
  if (account.isPending) return <Skeleton className="h-64" />;
  if (account.error) return <RequestError error={account.error} />;
  if (!allowed)
    return (
      <Card>
        <p role="alert">This area is available to administrators only.</p>
      </Card>
    );
  const counts = operations.data?.counts;
  return (
    <div lang="en" className="space-y-7">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="flex items-center gap-2 text-muted-foreground">
          <ShieldCheck size={20} />
          Monitor catalogue freshness and booking recovery.
        </p>
        <Button variant="outline" onClick={() => void refresh()}>
          <RefreshCw size={17} />
          Refresh
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { name: 'Pending work', value: counts?.pendingOutbox },
          { name: 'Needs intervention', value: counts?.exhaustedOutbox },
          { name: 'Booking reconciliation', value: counts?.reconciliation },
          { name: 'Pending refunds', value: counts?.refunds },
        ].map((item) => (
          <Card key={item.name} className="space-y-3">
            <p className="text-sm text-muted-foreground">{item.name}</p>
            <p className="text-3xl font-bold">{item.value ?? '—'}</p>
          </Card>
        ))}
      </div>
      {operations.error ? <RequestError error={operations.error} /> : null}
      {operations.data?.emailDeliveryIssues && (
        <Card className="space-y-4">
          <h2 className="text-xl font-semibold">Emails needing attention</h2>
          {operations.data.emailDeliveryIssues.items.length === 0 && (
            <p>No delivery issues on this page.</p>
          )}
          {operations.data.emailDeliveryIssues.items.map((issue) => (
            <div key={issue.id} className="space-y-1 border-t pt-3">
              <p className="font-semibold">
                {issue.kind.replaceAll('-', ' ')} · {issue.status}
              </p>
              <p>
                {
                  {
                    flight: 'Flight booking',
                    hotel: 'Hotel booking',
                    package: 'Package booking',
                    account: 'Account',
                  }[issue.product]
                }{' '}
                {issue.bookingId}
              </p>
              <p className="text-sm text-muted-foreground">
                Updated {new Date(issue.updatedAt).toLocaleString('en-GB')}
              </p>
            </div>
          ))}
          {(emailPage > 1 || operations.data.emailDeliveryIssues.hasMore) && (
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                disabled={emailPage === 1}
                onClick={() => setEmailPage(emailPage - 1)}
              >
                Previous
              </Button>
              <span>Page {emailPage}</span>
              <Button
                variant="outline"
                disabled={!operations.data.emailDeliveryIssues.hasMore}
                onClick={() => setEmailPage(emailPage + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </Card>
      )}
      {operations.data && (
        <Card className="space-y-4">
          <h2 className="text-xl font-semibold">Flight bookings in progress or under review</h2>
          {operations.data.flightReviews.length === 0 && (
            <p className="text-muted-foreground">No flight bookings need review.</p>
          )}
          {operations.data.flightReviews.map((item) => (
            <section key={item.id} className="space-y-1 border-t pt-4">
              <h3 className="font-semibold">Booking {item.id}</h3>
              <p>
                {item.status.replaceAll('_', ' ').toLowerCase()} ·{' '}
                {item.paymentStatus.replaceAll('_', ' ').toLowerCase()} ·{' '}
                {formatMinorAmount(item.totalAmount, item.currency, 'en-GB', 'code')}
              </p>
              {item.failureCode && <p>Review reason · {item.failureCode}</p>}
              <p className="text-sm text-muted-foreground">
                Updated {new Date(item.updatedAt).toLocaleString('en-GB')}
              </p>
            </section>
          ))}
        </Card>
      )}
      {operations.data && (
        <Card className="space-y-4">
          <h2 className="text-xl font-semibold">Supplier billing review</h2>
          {operations.data.settlementReviews.items.length === 0 && (
            <p className="text-muted-foreground">
              No reservations on this page need a supplier billing review.
            </p>
          )}
          {operations.data.settlementReviews.items.map((item) => (
            <section key={item.bookingId} className="space-y-2 border-t pt-4">
              <h3 className="font-semibold">{item.hotelName}</h3>
              <p className="text-sm">Booking {item.bookingId}</p>
              <p className="text-sm">
                Supplier confirmation {item.confirmationReference ?? 'unavailable'}
              </p>
              <dl className="grid gap-3 sm:grid-cols-2">
                <div>
                  <dt className="text-sm text-muted-foreground">Rechecked supplier fare</dt>
                  <dd>
                    {formatMinorAmount(item.quotedAmount, item.quotedCurrency, 'en-GB', 'code')}
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-muted-foreground">Supplier booking detail</dt>
                  <dd>
                    {item.report
                      ? formatMinorAmount(
                          item.report.reportedAmount,
                          item.report.reportedCurrency,
                          'en-GB',
                          'code',
                        )
                      : 'Reported amount unavailable'}
                  </dd>
                </div>
              </dl>
            </section>
          ))}
          {(settlementPage > 1 || operations.data.settlementReviews.hasMore) && (
            <nav aria-label="Supplier billing review pages" className="flex items-center gap-3">
              <Button
                variant="outline"
                disabled={settlementPage === 1}
                onClick={() => setSettlementPage(settlementPage - 1)}
              >
                Previous
              </Button>
              <span>Page {settlementPage}</span>
              <Button
                variant="outline"
                disabled={!operations.data.settlementReviews.hasMore}
                onClick={() => setSettlementPage(settlementPage + 1)}
              >
                Next
              </Button>
            </nav>
          )}
        </Card>
      )}
      <Card className="space-y-4">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <Activity size={22} />
          Hotel catalogue
        </h2>
        {catalog.error ? <RequestError error={catalog.error} /> : null}
        {catalog.data ? (
          <>
            <dl className="grid gap-5 sm:grid-cols-3">
              <div>
                <dt className="text-sm text-muted-foreground">Scheduled refresh</dt>
                <dd className="mt-1 font-semibold">
                  {catalog.data.enabled ? 'Enabled' : 'Disabled'}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-muted-foreground">Last complete import</dt>
                <dd className="mt-1">
                  {catalog.data.lastSucceededAt
                    ? new Date(catalog.data.lastSucceededAt).toLocaleString()
                    : 'No completed import yet'}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-muted-foreground">Next run</dt>
                <dd className="mt-1">
                  {catalog.data.nextRunAt
                    ? new Date(catalog.data.nextRunAt).toLocaleString()
                    : 'Not scheduled'}
                </dd>
              </div>
            </dl>
            {catalog.data.run ? (
              <div className="rounded-lg bg-muted p-4">
                <p className="font-semibold">{catalog.data.run.status}</p>
                <p className="mt-2 text-sm">
                  {catalog.data.run.tasks.succeeded} completed · {catalog.data.run.tasks.running}{' '}
                  running · {catalog.data.run.tasks.pending} pending ·{' '}
                  {catalog.data.run.tasks.failed} failed
                </p>
                {catalog.data.run.unavailableHotelNames > 0 ? (
                  <p className="mt-2 text-sm">
                    TBO returned no property name for {catalog.data.run.unavailableHotelNames} hotel
                    codes.
                  </p>
                ) : null}
                {catalog.data.run.unverifiedHotelLocations > 0 ? (
                  <p className="mt-2 text-sm">
                    TBO supplied conflicting location data for{' '}
                    {catalog.data.run.unverifiedHotelLocations} hotel codes. Only verified locations
                    are published.
                  </p>
                ) : null}
                {catalog.data.run.lastError ? (
                  <p className="mt-2 text-sm text-destructive">{catalog.data.run.lastError}</p>
                ) : null}
              </div>
            ) : null}
            <Button
              variant="outline"
              disabled={
                retryCatalog.isPending ||
                !catalog.data.readsEnabled ||
                catalog.data.run?.status !== 'FAILED'
              }
              onClick={() => retryCatalog.mutate()}
            >
              {retryCatalog.isPending ? 'Requesting…' : 'Retry catalogue synchronization'}
            </Button>
          </>
        ) : (
          <Skeleton className="h-24" />
        )}
        {retryCatalog.error ? <RequestError error={retryCatalog.error} /> : null}
      </Card>
      {operations.data && (
        <Card className="space-y-4">
          <h2 className="text-xl font-semibold">Flight cancellation requests</h2>
          {operations.data.flightCancellations.length === 0 && (
            <p className="text-muted-foreground">No open flight cancellation requests.</p>
          )}
          {operations.data.flightCancellations.map((item) => (
            <section key={item.id} className="space-y-3 border-t pt-4">
              <h3 className="font-semibold">Booking {item.id}</h3>
              <p>
                {item.status} · {item.held ? 'Held flight' : 'Ticketed flight'}
                {item.pnr && ' · PNR ' + item.pnr}
              </p>
              {['requested', 'quoted'].includes(item.status) && (
                <CancellationQuote
                  key={item.quoteId ?? item.id}
                  product="flight"
                  flight={item}
                  item={{
                    bookingId: item.id,
                    currency: item.currency,
                    totalAmount: item.totalAmount,
                  }}
                  onSaved={refresh}
                />
              )}
              <FlightAdminCancellation item={item} onSaved={refresh} />
            </section>
          ))}
        </Card>
      )}
      {operations.data?.emailMode === 'simulated' && (
        <p role="status">
          Resend test mode is active. Only anonymized checks go to a simulated inbox. Customers will
          not receive emails.
        </p>
      )}
      {operations.data?.emailMode === 'disabled' ? (
        <p>Email delivery is disabled.</p>
      ) : (
        operations.data?.emailMode && <DealEmail />
      )}
      <PackageEnquiries admin />
      <BookingRequests />
      <Card className="space-y-5">
        <h2 className="text-xl font-semibold">Cancellation requests</h2>
        {operations.data?.cancellations.length === 0 ? (
          <p className="text-muted-foreground">No cancellation requests need review.</p>
        ) : null}
        {operations.data?.cancellations.map((item) => (
          <section key={item.bookingId} className="border-t pt-5">
            <h3 className="font-semibold">{item.hotelName}</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Booking {item.bookingId} · {item.status}
            </p>
            {item.status === 'processing' ? (
              <p className="mt-3 text-sm text-muted-foreground">
                Cancellation is being reconciled with the supplier. Do not submit another
                cancellation.
              </p>
            ) : (
              <CancellationQuote item={item} onSaved={refresh} />
            )}
          </section>
        ))}
      </Card>
      <Card className="space-y-5">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <Clock size={22} />
          Pending delivery and recovery
        </h2>
        <p className="text-sm text-muted-foreground">
          Investigate the original payment or supplier reference before retrying. A retry resumes
          the existing durable operation.
        </p>
        {operations.data?.outbox.length === 0 ? (
          <p className="text-muted-foreground">No pending work.</p>
        ) : null}
        <div className="divide-y">
          {operations.data?.outbox.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div>
                <p className="font-medium">{item.kind.replaceAll('_', ' ')}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {item.attempts} attempts · Next attempt{' '}
                  {new Date(item.availableAt).toLocaleString()}
                </p>
                {item.lastError ? (
                  <p className="mt-1 text-sm text-destructive">{item.lastError}</p>
                ) : null}
              </div>
              <Button
                variant="outline"
                disabled={
                  retry.isPending ||
                  (item.kind.endsWith('_EMAIL') &&
                    item.attempts === 0 &&
                    new Date(item.availableAt) > new Date())
                }
                onClick={() => retry.mutate(item.id)}
              >
                Retry existing operation
              </Button>
            </div>
          ))}
        </div>
        {retry.error ? <RequestError error={retry.error} /> : null}
      </Card>
    </div>
  );
}
