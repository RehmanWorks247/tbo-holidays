'use client';

import {
  currencySchema,
  dateOnlySchema,
  formatMinorAmount,
  holidayEstimateRequestSchema,
  type HolidayPlan,
  holidayPlanSchema,
  type Hotel,
  type HotelRate,
  hotelSearchRequestSchema,
  mockHotelSearchRequestSchema,
} from '@hotel/contracts';
import { useQuery } from '@tanstack/react-query';
import { BedDouble, CalendarDays, ChevronRight, Pencil, Plane, Users } from 'lucide-react';
import Link from 'next/link';
import { useState, useSyncExternalStore } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Skeleton } from '@/components/ui/skeleton';
import { shoppingPreview } from '@/config/env';
import { BookingTerms } from '@/features/checkout/components/booking-terms';
import { useExpiredHotelQuote } from '@/features/checkout/utils/hotel-checkout-state';
import { flightErrorMessage } from '@/features/flights/flight-error';
import { FlightItinerary } from '@/features/flights/flight-itinerary';
import {
  HotelUnavailable,
  isHotelMissing,
} from '@/features/hotel-details/components/hotel-unavailable';
import { boardLabel } from '@/features/hotel-details/utils/board-label';
import { lowestRoomRate } from '@/features/hotel-details/utils/detail-search';
import { LivePriceCheck } from '@/features/hotel-search/components/live-price-check';
import { useLeadGuest } from '@/features/hotel-search/queries/lead-guest';
import { useRememberHotel } from '@/features/hotel-search/queries/recent-hotels';
import { useHotelSearch } from '@/features/hotel-search/queries/use-hotel-search';
import { serializeHotelLink } from '@/features/hotel-search/utils/search-params';
import { formatDate } from '@/lib/format-date';
import { formatMoney } from '@/lib/format-money';
import { updateShoppingUrl, useShoppingParams } from '@/lib/use-shopping-params';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { ApiError } from '@/services/api/api-client';
import { hotelsApi } from '@/services/api/hotels.api';

import styles from './holiday-deal.module.css';
import { HolidayDealNavigation } from './holiday-deal-navigation';
import { HolidayEstimate } from './holiday-estimate';
import { HolidayFlightLengths } from './holiday-flight-lengths';
import { HolidayFlightList } from './holiday-flight-list';
import { HolidayHotelCard } from './holiday-hotel-card';
import { HolidayRateCalendar } from './holiday-rate-calendar';
import {
  holidayDealResultsParams,
  type HolidaySearchDraft,
  readHolidayResults,
  suggestedHolidayDeparture,
} from './holiday-results-query';
import { packageEnquiryTarget, requestedReturnFlights } from './holiday-search-draft';
import { HolidayTripEditor } from './holiday-trip-editor';
import { addNights } from './itinerary';
import { useHolidayArrival } from './use-holiday-arrival';
import { type HolidayFlightOffer, useHolidayFlightOffers } from './use-holiday-flight-offers';

const dealKeys = [
  'dealDate',
  'dealNights',
  'dealOrigin',
  'dealArrival',
  'dealOffer',
  'dealRoom',
  'dealBags',
  'dealReturn',
  'dealBoard',
  'dealCurrency',
] as const;
type DealKey = (typeof dealKeys)[number];

export function HolidayDeal({ hotelId, today }: { hotelId: string; today: string }) {
  const params = useShoppingParams();
  const { resultsQuery, dealQuery } = holidayDealResultsParams(params);
  const { draft, invalid } = readHolidayResults(dealQuery, today);
  const details = useQuery({
    queryKey: ['hotel', hotelId],
    queryFn: ({ signal }) => hotelsApi.details(hotelId, signal),
    staleTime: 5 * 60_000,
    retry: false,
    enabled: !invalid,
  });
  if (!invalid && details.error)
    return (
      <HotelUnavailable
        product="holidays"
        missing={isHotelMissing(details.error)}
        onRetry={() => void details.refetch()}
      />
    );
  return (
    <div className={styles.page} data-hotel-results lang="en">
      <div className={styles.inner}>
        {(invalid || !details.data) && (
          <HolidayDealNavigation
            resultsHref={'/holidays?' + resultsQuery}
            hotelHref={'/hotels/' + encodeURIComponent(hotelId)}
          />
        )}
        {invalid ? (
          <p role="alert">Check the dates and rooms in your holiday search.</p>
        ) : details.data ? (
          <DealOptions
            hotel={details.data}
            draft={draft}
            today={today}
            resultsHref={'/holidays?' + resultsQuery}
          />
        ) : (
          <Skeleton className="h-80" aria-label="Loading your holiday" />
        )}
      </div>
    </div>
  );
}

function returnFlightStatus(
  arrival: ReturnType<typeof useHolidayArrival>,
  flights: ReturnType<typeof useHolidayFlightOffers>,
  chosenFlight: string | null,
) {
  if (flights.expired) return 'Refresh the flight search to see current fares.';
  if (flights.searching || (!arrival.code && arrival.loading)) return 'Checking return flights…';
  if (!arrival.code) {
    return arrival.error
      ? 'We couldn’t load the airport directory.'
      : 'We couldn’t match this hotel to a nearby airport. Ask our travel team about flights.';
  }
  if (flights.error) {
    if (!flights.failures.length) return flights.error.message; // Local itinerary validation
    return (
      flightErrorMessage(flights.error) ?? 'We couldn’t check return flights. Please try again.'
    );
  }
  return chosenFlight ? 'Choose a current flight option.' : 'No return fares found for this stay.';
}

function enquiryFlightTime(departure?: string): HolidayPlan['outboundTime'] {
  if (!departure) return;
  const hour = Number(departure.slice(11, 13));
  if (hour < 6) return 'Overnight';
  if (hour < 12) return 'Morning';
  if (hour < 18) return 'Afternoon';
  return 'Evening';
}

// The automatic choice can move to another room when its supplier rate expires.
// A traveller's explicitly selected rate uses its own expiry guard below.
function holidayFlightDealHref(
  hotelId: string,
  query: string,
  day: string,
  offer: HolidayFlightOffer,
) {
  const params = new URLSearchParams(query);
  params.delete('flightArrival');
  params.delete('dealArrival');
  const origin = offer.segments[0]?.[0]?.origin;
  if (origin) params.set('dealOrigin', origin);
  params.set('dealOffer', offer.choiceKey);
  params.set('dealDate', day);
  return '/holidays/' + encodeURIComponent(hotelId) + '?' + params;
}

function useDefaultRoom(options: HotelRate[], currency?: string) {
  function snapshot() {
    if (!currency) return;
    const now = Date.now();
    return lowestRoomRate(
      options.filter(
        (rate) =>
          rate.price.currency === currency &&
          Date.parse(rate.expiresAt) > now &&
          holidayEstimateRequestSchema.shape.rateId.safeParse(rate.rateId).success,
      ),
      '',
    );
  }
  return useSyncExternalStore(
    (refresh) => {
      const next = snapshot();
      if (!next) return () => {};
      const timeout = window.setTimeout(
        refresh,
        Math.max(1, Date.parse(next.expiresAt) - Date.now()),
      );
      return () => window.clearTimeout(timeout);
    },
    snapshot,
    () => undefined,
  );
}

function DealOptions({
  hotel,
  draft: original,
  today,
  resultsHref,
}: {
  hotel: Hotel;
  draft: HolidaySearchDraft;
  today: string;
  resultsHref: string;
}) {
  const params = useShoppingParams();
  const { locale, currency, hotelRateCurrency, acceptHotelRateCurrency } = useSitePreferences();
  const [perPerson, setPerPerson] = useState(true);
  const path = '/holidays/' + encodeURIComponent(hotel.id);
  function update(changes: Partial<Record<DealKey, string>>) {
    const next = new URLSearchParams(window.location.search);
    next.delete('dealArrival');
    next.delete('flightArrival');
    next.delete('dealNationality');
    next.delete('nationality');
    for (const key of dealKeys) {
      const value = changes[key];
      if (value) next.set(key, value);
      else if (value === '') next.delete(key);
    }
    updateShoppingUrl(path + '?' + next);
  }
  const stayLength = holidayPlanSchema.shape.stops.element.shape.nights.safeParse(
    Number(params.get('dealNights')),
  );
  const draft = { ...original, nights: stayLength.success ? stayLength.data : original.nights };
  const parsedDay = dateOnlySchema.safeParse(params.get('dealDate') ?? params.get('stayDate'));
  const explicitDay =
    parsedDay.success && parsedDay.data >= today && parsedDay.data < '9999-01-01'
      ? parsedDay.data
      : draft.checkIn;
  const day = explicitDay || suggestedHolidayDeparture(draft, today);
  const selectedReturn = dateOnlySchema.safeParse(params.get('dealReturn'));
  const returnDate =
    selectedReturn.success && selectedReturn.data > day
      ? selectedReturn.data
      : addNights(day, draft.nights);
  const fromFlightSearch = !params.has('dealAirports') && params.get('flightHotel') === hotel.id;
  const origin = params.get('dealOrigin') ?? (fromFlightSearch ? params.get('flightOrigin') : null);
  const arrival = useHolidayArrival(hotel);
  const dealCurrency = currencySchema.safeParse(params.get('dealCurrency')).data;
  useRememberHotel(hotel, {
    destination: draft.destination || hotel.city || hotel.id,
    checkIn: day,
    nights: draft.nights,
    rooms: draft.rooms,
    airport: draft.airport,
    additionalAirports: draft.additionalAirports,
    flexibility: draft.flexibility,
    currency: dealCurrency ?? hotelRateCurrency ?? currency,
  });
  const flights = useHolidayFlightOffers(draft, arrival.code, day, returnDate, dealCurrency);
  const chosenFlight = params.get('dealOffer');
  const fromOrigin = flights.offers.filter((choice) => choice.segments[0]?.[0]?.origin === origin);
  const choices = fromOrigin.length ? fromOrigin : flights.offers;
  const offer = chosenFlight
    ? flights.offers.find(
        (item) => item.choiceKey === chosenFlight || item.offerId === chosenFlight,
      )
    : (choices.find((choice) => {
        const arrivalDay = choice.segments[0]?.at(-1)?.arrival.slice(0, 10);
        const inboundDay = choice.segments[1]?.[0]?.departure.slice(0, 10);
        return arrivalDay && inboundDay === addNights(arrivalDay, draft.nights);
      }) ?? choices[0]);
  const checkIn = offer?.segments[0]?.at(-1)?.arrival.slice(0, 10) ?? day;
  const end = addNights(checkIn, draft.nights);
  const isMock = hotel.source === 'mock';
  const { country } = useLeadGuest();
  const nationality = country ?? '';
  const search = {
    destination: draft.destination || hotel.city || hotel.id,
    hotelId: hotel.id,
    checkIn,
    checkOut: end,
    rooms: draft.rooms,
    nationality: isMock ? undefined : nationality,
    currency: hotelRateCurrency ?? dealCurrency ?? currency,
  };
  const validated = hotelSearchRequestSchema.safeParse(search);
  const rates = useHotelSearch(
    isMock
      ? (mockHotelSearchRequestSchema.safeParse(search).data ?? null)
      : (validated.data ?? null),
  );
  const hotelResult = rates.data?.hotels.find((result) => result.hotel.id === hotel.id);
  const allRates = rates.error ? [] : (hotelResult?.rates ?? []);
  const board = params.get('dealBoard') ?? '';
  const boardOptions = [
    ...new Set(allRates.flatMap((rate) => (rate.mealType ? [rate.mealType] : []))),
  ];
  const bestRoom = lowestRoomRate(allRates, board);
  const roomOptions = board ? allRates.filter((rate) => rate.mealType === board) : allRates;
  const requestedRateId = params.get('dealRoom');
  const rateSources = [rates.data?.metadata?.source, hotelResult?.hotel.source, hotel.source];
  const matchingDates = offer && matchesStay(offer);
  const defaultRoom = useDefaultRoom(
    roomOptions,
    !requestedRateId && matchingDates && !rateSources.includes('mock') && !rates.isPlaceholderData
      ? offer.price.currency
      : undefined,
  );
  const requestedRoom = roomOptions.find((rate) => rate.rateId === requestedRateId);
  const expiredRoom = useExpiredHotelQuote(requestedRoom?.expiresAt);
  const room = requestedRateId ? (expiredRoom ? undefined : requestedRoom) : defaultRoom;
  const availableCurrency =
    rates.error instanceof ApiError ? rates.error.availableCurrency : undefined;
  function selectLeadGuest(code: string) {
    if (code !== nationality) update({ dealRoom: '' });
  }
  function selectionHref(choice: HolidayFlightOffer, reviewedRateId?: string) {
    const next = new URLSearchParams(params);
    next.delete('dealNationality');
    next.delete('nationality');
    if (choice.segments[0]?.at(-1)?.arrival.slice(0, 10) !== checkIn) next.delete('dealRoom');
    else if (reviewedRateId) next.set('dealRoom', reviewedRateId);
    return holidayFlightDealHref(hotel.id, next.toString(), day, choice);
  }
  function fareHref(choice: HolidayFlightOffer) {
    return (
      '/flights/review?' +
      new URLSearchParams({ offerId: choice.offerId, returnTo: selectionHref(choice) })
    );
  }
  function matchesStay(choice: HolidayFlightOffer) {
    return (
      choice.segments[0]?.[0]?.departure.slice(0, 10) === day &&
      choice.segments[0]?.at(-1)?.arrival.slice(0, 10) === checkIn &&
      choice.segments[1]?.[0]?.departure.slice(0, 10) === end
    );
  }
  function reviewHref(choice: HolidayFlightOffer) {
    if (!room || room.price.currency !== choice.price.currency || !matchesStay(choice)) return;
    return (
      '/holidays/review?' +
      new URLSearchParams({
        rateId: room.rateId,
        offerId: choice.offerId,
        returnTo: selectionHref(choice, room.rateId),
      })
    );
  }
  const packageReviewHref = offer && reviewHref(offer);
  const hotelParams = new URLSearchParams(serializeHotelLink(search));
  hotelParams.set('fromHolidays', offer ? selectionHref(offer).split('?')[1]! : params.toString());
  hotelParams.set('fromHolidayDeal', hotel.id);
  const hotelHref = '/hotels/' + encodeURIComponent(hotel.id) + '?' + hotelParams;
  const displayedRate = room ?? bestRoom;
  const selection =
    rateSources.includes('live') &&
    !rateSources.includes('mock') &&
    displayedRate &&
    (!requestedRateId || room) &&
    matchingDates &&
    offer?.price.currency === displayedRate.price.currency
      ? holidayEstimateRequestSchema.safeParse({
          rateId: displayedRate.rateId,
          offerId: offer.offerId,
        }).data
      : undefined;
  const guests = draft.rooms.reduce(
    (count, room) => count + room.adults + room.childrenAges.length,
    0,
  );
  const stayLabel = draft.nights + (draft.nights === 1 ? ' night' : ' nights');
  const departure = holidayPlanSchema.shape.airport.safeParse(offer?.segments[0]?.[0]?.origin);
  const enquiry = packageEnquiryTarget(
    {
      ...draft,
      checkIn: day,
      checkOut: end,
      flexibility: 0,
      departureMonth: undefined,
      hotelId: hotel.id,
      hotelName: hotel.name,
      destination: draft.destination || hotel.city || hotel.id,
      destinationLabel: hotel.city || draft.destinationLabel,
      destinationCountryCode: hotel.countryCode || draft.destinationCountryCode,
      ...(departure.success ? { airport: departure.data, additionalAirports: undefined } : {}),
    },
    today,
    offer && matchingDates
      ? {
          ...(checkIn !== day ? { firstCheckIn: checkIn } : {}),
          outboundTime: enquiryFlightTime(offer.segments[0]?.[0]?.departure),
          returnTime: enquiryFlightTime(offer.segments[1]?.[0]?.departure),
          requestedFlights: requestedReturnFlights(offer.segments),
        }
      : undefined,
    room,
  );
  return (
    <>
      <HolidayDealNavigation resultsHref={resultsHref} hotelHref={hotelHref} />
      <div className={styles.columns}>
        <div className={styles.leftRail}>
          <HolidayHotelCard hotel={hotel} locale={locale} />
          <HolidayTripEditor
            draft={draft}
            departure={day}
            board={board}
            boardOptions={boardOptions}
            onBoardChange={(value) => update({ dealBoard: value, dealRoom: '' })}
          />
        </div>
        <HolidayRateCalendar
          key={day.slice(0, 7)}
          selectedChecked={rates.isSuccess && !rates.isPlaceholderData}
          day={day}
          nights={draft.nights}
          today={today}
          selectedRate={bestRoom}
          showPerPerson={perPerson}
          onPriceBasisChange={setPerPerson}
          checkIn={checkIn}
          suggested={!explicitDay}
          board={board}
          search={validated.data}
          locale={locale}
          onSelect={(date) => {
            if (date !== explicitDay)
              update({ dealDate: date, dealOffer: '', dealRoom: '', dealReturn: '' });
          }}
        >
          {!isMock && <LivePriceCheck current={nationality} onConfirm={selectLeadGuest} />}
        </HolidayRateCalendar>
        <aside className={styles.summary} aria-label="Your holiday">
          <h2 id="holiday-summary-heading" tabIndex={-1}>
            Your holiday
          </h2>
          <div className={styles.summaryBody}>
            <h3>{hotel.name}</h3>
            <p className={styles.fact}>
              <CalendarDays size={16} />
              {formatDate(day, locale)} · {stayLabel}
            </p>
            {(room?.mealType || board) && (
              <p className={styles.board}>{boardLabel(room?.mealType || board)}</p>
            )}
            <p className={styles.fact}>
              <Users size={16} aria-hidden="true" /> {guests} {guests === 1 ? 'guest' : 'guests'} ·{' '}
              {draft.rooms.length} {draft.rooms.length === 1 ? 'room' : 'rooms'}
            </p>
            <div className={styles.summaryBlock}>
              <h4>
                <BedDouble size={18} aria-hidden="true" /> Hotel stay
              </h4>
              <p className={styles.stayDates}>
                <time dateTime={checkIn}>{formatDate(checkIn, locale)}</time>
                {' – '}
                <time dateTime={end}>{formatDate(end, locale)}</time>
              </p>
              {rates.error ? (
                <>
                  <RequestError context="hotel-search" error={rates.error} />
                  {availableCurrency && availableCurrency !== search.currency ? (
                    <button
                      className={styles.textButton}
                      onClick={() => acceptHotelRateCurrency(availableCurrency)}
                    >
                      Show rates in {availableCurrency}
                    </button>
                  ) : (
                    <button className={styles.textButton} onClick={() => void rates.refetch()}>
                      Try again
                    </button>
                  )}
                </>
              ) : bestRoom ? (
                <>
                  <label className={styles.roomPicker}>
                    Room and board
                    <select
                      id="holiday-room-picker"
                      value={room?.rateId ?? ''}
                      onChange={(event) => update({ dealRoom: event.target.value })}
                    >
                      <option value="" disabled>
                        Choose a room option
                      </option>
                      {roomOptions.map((rate) => (
                        <option key={rate.rateId} value={rate.rateId}>
                          {[
                            rate.terms?.roomNames.join(' + ') || rate.roomName,
                            boardLabel(rate.mealType),
                            rate.refundable ? 'Refundable' : undefined,
                            formatMoney(rate.price, locale),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </option>
                      ))}
                    </select>
                  </label>
                  {requestedRateId && !room && (
                    <p role="status">
                      Your previous room rate is unavailable.{' '}
                      <button
                        className={styles.textButton}
                        onClick={() => {
                          update({ dealRoom: '' });
                          void rates.refetch();
                        }}
                      >
                        Refresh room options
                      </button>
                    </p>
                  )}
                  {room && (
                    <details className={styles.conditions} key={room.rateId}>
                      <summary>Room conditions</summary>
                      <BookingTerms
                        terms={room.terms}
                        policies={room.cancellationPolicies}
                        mealType={room.mealType}
                        refundable={room.refundable}
                        locale={locale}
                      />
                    </details>
                  )}
                  <Link href={hotelHref}>Choose room and board</Link>
                </>
              ) : (
                <p role="status">
                  {(!isMock && !nationality) || rates.isFetching
                    ? 'Checking room rates…'
                    : board
                      ? 'No rooms on this board basis. Change the board to check other rooms.'
                      : 'No room rates for this stay.'}
                </p>
              )}
            </div>
            <div className={styles.summaryBlock}>
              <h4>
                <Plane size={17} aria-hidden="true" /> Return flights
              </h4>
              {!offer && arrival.code && flights.origins.length > 0 && (
                <p className={styles.fact}>
                  {flights.origins.length > 3
                    ? flights.origins.length + ' departure airports'
                    : flights.origins.join(', ')}{' '}
                  → {arrival.code} · {formatDate(day, locale)} – {formatDate(returnDate, locale)}
                </p>
              )}
              {offer ? (
                <FlightItinerary
                  legs={offer.segments}
                  locale={locale}
                  airportNames={arrival.airportNames}
                  layout="holiday-summary"
                />
              ) : (
                <p role="status">{returnFlightStatus(arrival, flights, chosenFlight)}</p>
              )}
              {arrival.error && !arrival.code && (
                <button
                  type="button"
                  className={styles.textButton}
                  onClick={() => void arrival.retry()}
                >
                  Retry airport lookup
                </button>
              )}
              {flights.offers.length === 0 &&
                flights.availableCurrency &&
                flights.availableCurrency !== flights.currency && (
                  <button
                    type="button"
                    className={styles.textButton}
                    onClick={() =>
                      update({ dealCurrency: flights.availableCurrency, dealOffer: '' })
                    }
                  >
                    Show fares in {flights.availableCurrency}
                  </button>
                )}
              {flights.offers.length === 0 && flights.expired && (
                <button
                  type="button"
                  className={styles.textButton}
                  disabled={flights.searching}
                  onClick={flights.refresh}
                >
                  Refresh expired fares
                </button>
              )}
              {!flights.offers.length && !flights.searching && !!flights.failures.length && (
                <button type="button" className={styles.textButton} onClick={flights.refresh}>
                  Retry flight search
                </button>
              )}
              {flights.offers.length > 0 && (
                <a className={styles.changeFlight} href="#alternative-flights">
                  <Pencil size={14} aria-hidden="true" />
                  {offer ? 'Change flights' : 'View flights'}
                </a>
              )}
            </div>
            {(bestRoom || offer) && (
              <section className={styles.breakdown} aria-label="Price breakdown">
                <h4>Price breakdown</h4>
                <dl>
                  {bestRoom && (
                    <>
                      <dt>Hotel{room ? '' : ' from'}</dt>
                      <dd>
                        {formatMoney((room ?? bestRoom).price, locale)} <small>for your stay</small>
                      </dd>
                    </>
                  )}
                  {offer && (
                    <>
                      <dt>Flights</dt>
                      <dd>
                        {formatMoney(offer.price, locale)} <small>for all passengers</small>
                      </dd>
                    </>
                  )}
                  {displayedRate?.averagePerTraveller !== undefined && (
                    <>
                      <dt>Hotel per person</dt>
                      <dd>
                        {formatMinorAmount(
                          displayedRate.averagePerTraveller,
                          displayedRate.price.currency,
                          locale,
                        )}
                      </dd>
                    </>
                  )}
                </dl>
                {flights.staging && offer && <small>Staging flight fare</small>}
                {selection && displayedRate && (
                  <HolidayEstimate
                    key={selection.rateId + selection.offerId}
                    selection={selection}
                    roomDeadline={displayedRate.expiresAt}
                    locale={locale}
                    from={!room}
                  />
                )}
              </section>
            )}
            {packageReviewHref ? (
              <Link
                className={styles.continue}
                prefetch={false}
                href={packageReviewHref}
                aria-label="Continue to review flight + hotel prices"
              >
                Continue <ChevronRight size={17} />
              </Link>
            ) : !offer ? (
              <Link className={styles.continue} href={hotelHref}>
                Continue with hotel only <ChevronRight size={17} />
              </Link>
            ) : !room && bestRoom ? (
              <a href="#holiday-room-picker" className={styles.continue}>
                Choose a room to continue <ChevronRight size={17} />
              </a>
            ) : null}
            {room && offer && room.price.currency !== offer.price.currency && (
              <p role="status">
                Choose the same currency for the flight and hotel to review their combined price.
              </p>
            )}
            {offer && !matchingDates && (
              <div className={styles.dateNotice} role="status">
                <p>
                  These flights arrive on {formatDate(checkIn, locale)}. Check-out after {stayLabel}{' '}
                  is {formatDate(end, locale)}.
                </p>
                {returnDate !== end && (
                  <button
                    type="button"
                    className={styles.textButton}
                    onClick={() =>
                      update({
                        dealReturn: end,
                        dealOrigin: offer.segments[0]?.[0]?.origin,
                        dealRoom: '',
                        dealOffer: '',
                      })
                    }
                  >
                    Use return date {formatDate(end, locale)}
                  </button>
                )}
              </div>
            )}
            {offer && (
              <Link className={styles.textButton} prefetch={false} href={fareHref(offer)}>
                Continue to fare review <ChevronRight size={17} />
              </Link>
            )}
            {enquiry.href && (!offer || matchingDates) && (
              <Link className={styles.textButton} href={enquiry.href}>
                {shoppingPreview ? 'Review your itinerary' : 'Review a flight + hotel enquiry'}
              </Link>
            )}
            {enquiry.error && <p role="status">{enquiry.error}</p>}
            <small>
              {shoppingPreview
                ? 'You can compare test prices and share an itinerary. Bookings are disabled in this preview.'
                : 'Hotel and flight checkouts are separate. Review both prices together to request a package.'}
            </small>
          </div>
        </aside>
      </div>
      {flights.offers.length > 0 && (
        <section id="alternative-flights" className={styles.alternatives}>
          <h2>Alternative flights</h2>
          <HolidayFlightList
            key={JSON.stringify([
              arrival.code,
              flights.origins,
              day,
              returnDate,
              draft.nights,
              draft.rooms,
              flights.currency,
            ])}
            search={flights}
            onCurrencyChange={
              dealCurrency ? (next) => update({ dealCurrency: next, dealOffer: '' }) : undefined
            }
            showPerPerson={perPerson}
            groupBags={params.get('dealBags') === 'all'}
            onGroupBagsChange={(checked) => update({ dealBags: checked ? 'all' : '' })}
            selected={offer}
            airportNames={arrival.airportNames}
            continueHref={(choice) => reviewHref(choice) ?? fareHref(choice)}
            onChoose={(choice) => {
              updateShoppingUrl(selectionHref(choice));
              document.getElementById('holiday-summary-heading')?.focus();
            }}
            lengths={
              <HolidayFlightLengths
                nights={draft.nights}
                rooms={draft.rooms}
                selected={offer}
                locale={locale}
                perPerson={perPerson && offer?.averagePerTraveller !== undefined}
                ready={!!room && !!matchingDates && !flights.searching && !flights.failures.length}
                onChange={(nights, airport, inbound) =>
                  update({
                    dealNights: String(nights),
                    dealOrigin: airport ?? '',
                    dealOffer: '',
                    dealRoom: '',
                    dealReturn: inbound ?? '',
                  })
                }
              />
            }
          />
        </section>
      )}
    </>
  );
}
