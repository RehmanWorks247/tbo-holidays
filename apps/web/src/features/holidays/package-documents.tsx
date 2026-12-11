'use client';

import { useAuth } from '@clerk/nextjs';
import {
  packageDocumentMaxBytes,
  type PackageDocumentMetadata,
  type PackageOffer,
} from '@hotel/contracts';
import { useMutation,useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { publicEnvironment } from '@/config/env';
import { formatDateTime } from '@/lib/format-date';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { requireSessionToken } from '@/services/api/api-client';
import { packageOffersApi } from '@/services/api/package-offers.api';

const documentTypes: Record<PackageDocumentMetadata['kind'], string> = {
  itinerary: 'Itinerary',
  'hotel-voucher': 'Hotel voucher',
  'flight-ticket': 'Flight ticket',
  'transfer-voucher': 'Transfer voucher',
};

function DocumentRow({
  item,
  offerId,
  staff,
  onChange,
}: {
  item: PackageDocumentMetadata;
  offerId: string;
  staff: boolean;
  onChange: () => void;
}) {
  const { getToken } = useAuth();
  const { locale } = useSitePreferences();
  const [confirm, setConfirm] = useState(false);
  const remove = useMutation({
    mutationFn: async () =>
      packageOffersApi.withdrawDocument(offerId, item.id, await requireSessionToken(getToken)),
    onSuccess: onChange,
  });
  const download = useMutation({
    mutationFn: async () => {
      const token = await requireSessionToken(getToken);
      const response = await fetch(
        publicEnvironment.apiUrl.replace(/\/$/, '') +
          '/users/me/package-offers/' +
          encodeURIComponent(offerId) +
          '/documents/' +
          encodeURIComponent(item.id),
        {
          headers: { Authorization: 'Bearer ' + token },
          cache: 'no-store',
          signal: AbortSignal.timeout(60000),
        },
      );
      if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/pdf')
        throw new Error('Document unavailable');
      const url = URL.createObjectURL(await response.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = item.kind + '-' + item.id + '.pdf';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });
  return (
    <li className="space-y-2 rounded-md border p-3">
      <p className="font-semibold">{item.title}</p>
      <p>
        {documentTypes[item.kind]} · PDF · {formatDateTime(item.createdAt, locale)}
      </p>
      {staff ? (
        confirm ? (
          <div className="flex flex-wrap items-center gap-2">
            <p>This will remove the traveller’s access to this file.</p>
            <Button disabled={remove.isPending} onClick={() => remove.mutate()}>
              Confirm withdrawal
            </Button>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              Keep file
            </Button>
          </div>
        ) : (
          <Button variant="outline" onClick={() => setConfirm(true)}>
            Withdraw document
          </Button>
        )
      ) : (
        <Button variant="outline" disabled={download.isPending} onClick={() => download.mutate()}>
          Download {documentTypes[item.kind].toLowerCase()}
        </Button>
      )}
      {remove.error && <RequestError error={remove.error} />}
      {download.error && (
        <p role="alert">
          The document could not be downloaded. Refresh your package and try again.
        </p>
      )}
    </li>
  );
}

export function PackageDocuments({
  offer,
  staff = false,
}: {
  offer: PackageOffer;
  staff?: boolean;
}) {
  const { userId, getToken } = useAuth();
  const [error, setError] = useState('');
  const list = useQuery({
    queryKey: ['package-documents', userId, staff, offer.id],
    queryFn: async ({ signal }) =>
      packageOffersApi.documents(offer.id, staff, await requireSessionToken(getToken), signal),
    enabled: !!userId,
    refetchInterval: 60000,
  });
  const upload = useMutation({
    mutationFn: async (data: FormData) =>
      packageOffersApi.uploadDocument(offer.id, data, await requireSessionToken(getToken)),
  });
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get('document');
    if (
      !(file instanceof File) ||
      file.type !== 'application/pdf' ||
      file.size > packageDocumentMaxBytes ||
      !file.size
    ) {
      setError('Select a PDF of up to 5 MB.');
      return;
    }
    setError('');
    upload.mutate(data, {
      onSuccess: () => {
        form.reset();
        void list.refetch();
      },
    });
  }
  return (
    <section className="space-y-3 rounded-xl border p-4 print:hidden">
      <h2 className="text-xl font-semibold">Travel documents</h2>
      {list.isPending && <p>Loading documents…</p>}
      {list.error && <RequestError error={list.error} />}
      {list.data &&
        (list.data.length ? (
          <ul className="space-y-2">
            {list.data.map((item) => (
              <DocumentRow
                key={item.id}
                item={item}
                offerId={offer.id}
                staff={staff}
                onChange={() => void list.refetch()}
              />
            ))}
          </ul>
        ) : (
          <p>
            {staff
              ? 'No documents have been issued.'
              : 'Your travel team will add your issued documents here.'}
          </p>
        ))}
      {staff && (
        <details>
          <summary className="cursor-pointer font-semibold">Issue a traveller document</summary>
          <form onSubmit={submit} className="space-y-3 py-3">
            <label className="field-label">
              Document type
              <select name="kind" className="w-full rounded-md border p-2">
                {Object.entries(documentTypes)
                  .filter(([kind]) => kind !== 'flight-ticket' || offer.includesFlights)
                  .map(([kind, label]) => (
                    <option key={kind} value={kind}>
                      {label}
                    </option>
                  ))}
              </select>
            </label>
            <label className="field-label">
              Title for the traveller
              <Input name="title" required maxLength={100} />
            </label>
            <label className="field-label">
              Supplier-issued PDF (up to 5 MB)
              <Input name="document" required type="file" accept="application/pdf" />
            </label>
            <label className="flex items-start gap-2">
              <input className="mt-1" required type="checkbox" name="verified" value="true" />I
              checked this customer copy against the confirmed reservation and verified the
              traveller names and dates.
            </label>
            <Button type="submit" disabled={upload.isPending}>
              Issue document
            </Button>
            {error && <p role="alert">{error}</p>}
            {upload.error && <RequestError error={upload.error} />}
            {upload.isSuccess && (
              <p role="status">The document is available in the traveller’s account.</p>
            )}
          </form>
        </details>
      )}
    </section>
  );
}
