import { Suspense } from 'react';

import { HotelUnavailable } from '@/features/hotel-details/components/hotel-unavailable';

export default function HotelNotFound() {
  return (
    <Suspense>
      <HotelUnavailable product="holidays" missing />
    </Suspense>
  );
}
