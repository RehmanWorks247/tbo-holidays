'use client';

import { useAuth } from '@clerk/nextjs';
import { Download } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { publicEnvironment } from '@/config/env';
import { requireSessionToken } from '@/services/api/api-client';

export function BookingDocument({
  bookingId,
  type,
  product = 'hotel',
}: { bookingId: string } & (
  | { product?: 'hotel'; type: 'receipt' | 'voucher' }
  | { product: 'flight'; type: 'receipt' | 'ticket' }
)) {
  const { getToken } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  async function download() {
    setPending(true);
    setError(false);
    try {
      const token = await requireSessionToken(getToken);
      const prefix = product === 'flight' ? '/flights/bookings' : '/bookings';
      const response = await fetch(
        `${publicEnvironment.apiUrl}${prefix}/${encodeURIComponent(bookingId)}/document?type=${type}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
          signal: AbortSignal.timeout(20_000),
        },
      );
      if (!response.ok || !response.headers.get('Content-Type')?.includes('text/html'))
        throw new Error('Document unavailable');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${type}-${bookingId}.html`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <div lang="en">
      <Button variant="outline" disabled={pending} onClick={() => void download()}>
        <Download size={17} />
        {pending
          ? 'Preparing…'
          : type === 'ticket'
            ? 'Download flight ticket'
            : type === 'voucher'
              ? 'Download hotel voucher'
              : 'Download payment receipt'}
      </Button>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          We couldn’t download this document. Please try again.
        </p>
      ) : null}
    </div>
  );
}
