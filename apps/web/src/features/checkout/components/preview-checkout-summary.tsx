import Link from 'next/link';

import { previewEnquiryHref } from '@/features/holidays/holiday-search-draft';
import { PreviewFlightSummary } from '@/features/hotel-details/components/preview-flight-summary';
import {
  type PreviewFlight,
  previewHotelDates,
  type previewStayPrice,
} from '@/features/hotel-search/data/preview-flights';
import {
  changePreviewDestination,
  type PreviewHotel,
  previewHref,
  previewMoney,
  previewResultsHref,
  type PreviewRoom,
  type PreviewStay,
} from '@/features/hotel-search/data/preview-hotels';

import { CheckoutHotelDetails, CheckoutStayDetails } from './checkout-hotel-details';
import styles from './checkout-summary.module.css';
import type { transfersForPreviewStay } from './preview-transfer-options';

export function PreviewCheckoutSummary({
  context,
  hotel,
  room,
  stay,
  transfer,
  transferRoute,
  airportTransfer,
  price,
  sampleTotal,
  flight,
}: {
  context: Record<string, string>;
  hotel: PreviewHotel;
  room: PreviewRoom;
  stay: PreviewStay;
  transfer?: ReturnType<typeof transfersForPreviewStay>['options'][number];
  transferRoute?: string;
  airportTransfer: boolean;
  price: ReturnType<typeof previewStayPrice>;
  sampleTotal: number;
  flight: PreviewFlight | undefined;
}) {
  const dates = previewHotelDates(stay, flight);
  const rooms = stay.rooms.map((occupancy, roomIndex) => ({
    ...occupancy,
    roomIndex,
    name: room.name,
  }));
  const partySize = rooms.reduce(
    (count, item) => count + item.adults + item.childrenAges.length,
    0,
  );

  return (
    <aside className={styles.card} aria-label="Your booking summary">
      <h2 className={styles.reference}>Your booking preview</h2>
      <CheckoutHotelDetails
        name={hotel.name}
        photo={hotel.image}
        stars={hotel.stars}
        location={hotel.location}
        detailsHref={previewHref(`/preview/hotels/${hotel.id}`, stay, {
          ...context,
          room: room.id,
        })}
        changeHref={previewResultsHref(stay, context.returnSearch)}
        preview
      />
      <CheckoutStayDetails
        rooms={rooms}
        checkIn={dates.checkIn}
        checkOut={dates.checkOut}
        mealType={room.board}
        locale="en-GB"
      />
      <p className={styles.previewTerms}>
        {room.refundable ? 'Flexible cancellation · sample terms' : 'Non-refundable · sample terms'}
      </p>
      {flight && (
        <div className={styles.section}>
          <PreviewFlightSummary flight={flight} compact />
        </div>
      )}
      <section className={styles.section} aria-labelledby="preview-price-heading">
        <h3 className={styles.subheading} id="preview-price-heading">
          Price breakdown
        </h3>
        <dl className={styles.prices}>
          <div>
            <dt>Hotel stay</dt>
            <dd>{previewMoney(price.lodging)}</dd>
          </div>
          {flight && (
            <div>
              <dt>
                Return flights <small>All travellers</small>
              </dt>
              <dd>{previewMoney(price.flights)}</dd>
            </div>
          )}
          <div>
            <dt>
              {transfer?.name ?? 'Transfers'}
              {transfer && transferRoute && <small>{transferRoute}</small>}
            </dt>
            <dd>{transfer ? previewMoney(transfer.priceMinor) : 'Not included'}</dd>
          </div>
          <div className={styles.total}>
            <dt>
              Total price<small>GBP · sample price</small>
            </dt>
            <dd aria-live="polite">{previewMoney(sampleTotal)}</dd>
          </div>
          <div className={styles.perPerson}>
            <dt>Average per person</dt>
            <dd>{previewMoney(Math.round(sampleTotal / partySize))}</dd>
          </div>
        </dl>
      </section>
      {flight && (
        <div className={styles.enquiry}>
          <Link
            href={previewEnquiryHref(changePreviewDestination(stay, hotel.destination), {
              airportTransfer,
              board: room.board === 'Breakfast included' ? 'Breakfast' : 'Any board',
            })}
          >
            Use these preferences for a real package enquiry
          </Link>
        </div>
      )}
    </aside>
  );
}
