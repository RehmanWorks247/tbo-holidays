'use client';

import {
  type HotelSearchRequest,
  hotelSearchRequestSchema,
  type HotelSearchSuggestion,
} from '@hotel/contracts';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Heart, PlaneTakeoff } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { publicEnvironment } from '@/config/env';
import { addNights } from '@/features/holidays/itinerary';
import { formatMoney } from '@/lib/format-money';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { hotelsApi } from '@/services/api/hotels.api';

import { useLeadGuest } from '../queries/lead-guest';
import { recentHotelHref } from '../queries/recent-hotels';
import { useHotelSearch } from '../queries/use-hotel-search';
import { useSavedHotels } from '../queries/use-saved-hotels';
import { hotelResultHref, lowestHotelRate } from '../utils/hotel-map';
import styles from './hotel-strip.module.css';
import { HotelStripPhoto } from './hotel-strip-photo';

function Pick({
  hotel,
  stay,
  nights,
  showPrices,
}: {
  hotel: HotelSearchSuggestion;
  stay: Omit<HotelSearchRequest, 'destination' | 'hotelId'>;
  nights: number;
  showPrices: boolean;
}) {
  const { locale } = useSitePreferences();
  const { ids, pending, toggle } = useSavedHotels();
  const saved = ids.includes(hotel.id);
  const search = { ...stay, destination: hotel.destinationId, hotelId: hotel.id };
  const request = hotelSearchRequestSchema.safeParse(search);
  const rates = useHotelSearch(showPrices && request.success ? request.data : null);
  // Never show inventory from a previous stay or a neighbouring property.
  const current =
    showPrices && request.success && !rates.isPlaceholderData && !rates.error
      ? rates.data?.hotels.find((row) => row.hotel.id === hotel.id)
      : undefined;
  const lowest = current && lowestHotelRate(current.rates);
  const perPerson = lowest?.averagePerTraveller;
  const supplements = lowest?.terms?.supplements.some((term) => term.payment === 'at-property');
  const images = [...(hotel.image ? [hotel.image] : []), ...(current?.hotel.images ?? [])];
  const packageHref = recentHotelHref({
    id: hotel.id,
    name: hotel.name,
    city: hotel.destinationName,
    destination: hotel.destinationId,
    checkIn: stay.checkIn,
    nights,
    rooms: stay.rooms,
    currency: stay.currency,
    airport: 'LON',
  });
  return (
    <article className={styles.card} aria-label={hotel.name}>
      <Link href={hotelResultHref(hotel.id, search)} prefetch={false}>
        <HotelStripPhoto id={hotel.id} supplied={images} />
        <div className={styles.details}>
          <h3>{hotel.name}</h3>
          <p>{[hotel.destinationName, hotel.countryName].filter(Boolean).join(', ')}</p>
          {showPrices && (
            <div className={styles.pricing} aria-live="polite">
              {rates.isFetching ? (
                'Checking prices…'
              ) : rates.error ? (
                'Rates unavailable. Check rooms again.'
              ) : !lowest ? (
                'No rooms for these dates'
              ) : (
                <>
                  <p>
                    Hotel from{' '}
                    <b>
                      {formatMoney(
                        {
                          currency: lowest.price.currency,
                          totalAmount: perPerson ?? lowest.price.totalAmount,
                        },
                        locale,
                      )}
                    </b>{' '}
                    {perPerson !== undefined ? 'per person' : 'total'}
                  </p>
                  {perPerson !== undefined && (
                    <small>{formatMoney(lowest.price, locale)} total for two</small>
                  )}
                  {supplements && <small>Extra charges at the hotel</small>}
                </>
              )}
            </div>
          )}
          <strong>
            View rooms <ArrowRight size={18} aria-hidden="true" />
          </strong>
        </div>
      </Link>
      <button
        type="button"
        disabled={pending}
        aria-label={(saved ? 'Unsave ' : 'Save ') + hotel.name}
        aria-pressed={saved}
        onClick={() => toggle(hotel.id)}
      >
        <Heart size={20} fill={saved ? 'currentColor' : 'none'} aria-hidden="true" />
      </button>
      <Link href={packageHref} className={styles.flights} prefetch={false}>
        <PlaneTakeoff size={18} aria-hidden="true" />
        Check flights + hotel
      </Link>
    </article>
  );
}

function CompareStays({ hotels }: { hotels: HotelSearchSuggestion[] }) {
  const { hotelRateCurrency, currency } = useSitePreferences();
  const { country } = useLeadGuest();
  const { error } = useSavedHotels();
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const [checkIn, setCheckIn] = useState(() => addNights(today, 30));
  const [nights, setNights] = useState(Math.min(2, publicEnvironment.maxStayNights));
  const [showPrices, setShowPrices] = useState(false);
  const valid = checkIn >= today && checkIn <= addNights(today, 365);
  const stay = {
    checkIn,
    checkOut: valid ? addNights(checkIn, nights) : '',
    rooms: [{ adults: 2, childrenAges: [] }],
    currency: hotelRateCurrency ?? currency,
    nationality: country ?? '',
  };
  return (
    <section className={styles.section} aria-labelledby="picks-heading" lang="en">
      <div className={styles.heading}>
        <h2 id="picks-heading">Hotel picks for two</h2>
        <Link href="/hotels" className={styles.browse}>
          All hotels <ArrowRight size={17} aria-hidden="true" />
        </Link>
      </div>
      <form
        className={styles.compare}
        aria-label="Compare hotel prices"
        onSubmit={(event) => {
          event.preventDefault();
          setShowPrices(valid);
        }}
      >
        <label>
          Check-in
          <input
            required
            type="date"
            value={checkIn}
            min={today}
            max={addNights(today, 365)}
            onChange={(event) => {
              setCheckIn(event.target.value);
              setShowPrices(false);
            }}
          />
        </label>
        <label>
          Stay length
          <select
            value={nights}
            onChange={(event) => {
              setNights(Number(event.target.value));
              setShowPrices(false);
            }}
          >
            {Array.from({ length: Math.min(30, publicEnvironment.maxStayNights) }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1} {i ? 'nights' : 'night'}
              </option>
            ))}
          </select>
        </label>
        <button disabled={!valid || !country || showPrices} type="submit">
          {showPrices ? 'Dates selected' : 'Show hotel prices'}
        </button>
        <p>1 room · 2 adults · Flights priced separately</p>
      </form>
      {error && <p role="alert">{error}</p>}
      {valid ? (
        <div className={styles.row}>
          {hotels.map((hotel) => (
            <Pick
              key={hotel.id}
              hotel={hotel}
              stay={stay}
              nights={nights}
              showPrices={showPrices}
            />
          ))}
        </div>
      ) : (
        <p role="status">Choose a check-in date within the next year.</p>
      )}
    </section>
  );
}

export function HotelPicks() {
  const start = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = start.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '250px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const featured = useQuery({
    queryKey: ['featured-hotels', 4],
    queryFn: ({ signal }) => hotelsApi.suggestions('', signal, true, 4),
    enabled: visible,
    staleTime: 300000,
    retry: false,
  });
  const hotels =
    featured.data?.source === 'live'
      ? featured.data.suggestions.filter((hit) => hit.type === 'hotel')
      : [];
  // Optional catalogue recommendations never prevent the main search from rendering.
  return <div ref={start}>{hotels.length > 0 && <CompareStays hotels={hotels} />}</div>;
}
