import type { BookingResponse } from '@hotel/contracts';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { hotelSearchHref } from '@/features/hotel-search/utils/search-params';

export function ExpiredHotelQuote({ booking }: { booking: BookingResponse }) {
  const roomsHref = hotelSearchHref(
    {
      hotelId: booking.hotel.id,
      checkIn: booking.checkIn,
      checkOut: booking.checkOut,
      rooms: booking.rooms.map(({ adults, childrenAges }) => ({ adults, childrenAges })),
      currency: booking.price.currency,
    },
    booking.hotel.id,
  );
  return (
    <Card className="space-y-3" lang="en">
      <h2 className="font-semibold">Your room quote has expired</h2>
      <p>Check current prices at {booking.hotel.name} for your dates and guests.</p>
      <Button asChild variant="outline">
        <Link href={roomsHref}>Check rooms again</Link>
      </Button>
    </Card>
  );
}
