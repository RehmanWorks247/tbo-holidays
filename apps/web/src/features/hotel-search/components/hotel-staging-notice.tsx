import { Info } from 'lucide-react';

import { publicEnvironment } from '@/config/env';

export function HotelStagingNotice() {
  return (
    <p
      role="note"
      lang="en"
      className="my-3 flex items-start gap-2 rounded-xl border border-border bg-muted px-4 py-3 text-sm text-foreground"
    >
      <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>
        TBO staging supplies test rates and availability.{' '}
        {publicEnvironment.hotelStagingCheckout
          ? 'Use test guest details. Any booking confirmation is for testing only.'
          : 'Hotel booking is disabled.'}
      </span>
    </p>
  );
}
