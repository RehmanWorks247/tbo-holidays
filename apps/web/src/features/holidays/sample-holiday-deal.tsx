'use client';

import { CalendarDays, ChevronRight, Pencil, ShieldCheck, Users } from 'lucide-react';
import type { ReactNode } from 'react';

import {
  canonicalSampleAirport,
  type PreviewFlight,
  previewHotelDates,
  previewStayPrice,
  sampleAirport,
} from '@/features/hotel-search/data/preview-flights';
import {
  previewComparisonAirports,
  type PreviewHotel,
  previewHref,
  previewMoney,
  type PreviewRoom,
  type PreviewStay,
} from '@/features/hotel-search/data/preview-hotels';
import { updateShoppingUrl } from '@/lib/use-shopping-params';

import { CalendarPriceToggle, HolidayDepartureCalendar } from './holiday-departure-calendar';
import { type HolidaySearchDraft } from './holiday-results-query';
import { HolidayTripEditor } from './holiday-trip-editor';
import { addNights, travelDate } from './itinerary';
import { SampleAlternativeFlights, SampleFlightLeg } from './sample-alternative-flights';
import styles from './sample-holiday-deal.module.css';

export function SampleHolidayDeal({
  hotel,
  context,
  hotelCard,
  roomSection,
  room,
  stay,
  flight,
}: {
  hotel: PreviewHotel;
  context: Record<string, string>;
  hotelCard: ReactNode;
  roomSection: ReactNode;
  room: PreviewRoom;
  stay: PreviewStay;
  flight: PreviewFlight;
}) {
  const originalQuery = new URLSearchParams(context.returnSearch ?? '');
  const perPerson = (context.priceView ?? originalQuery.get('priceView')) !== 'total';
  const searchAirports = previewComparisonAirports(context.searchAirports) ?? [
    stay.departureAirport,
    ...(stay.additionalAirports ?? []),
  ];
  const guests = stay.rooms.reduce(
    (count, group) => count + group.adults + group.childrenAges.length,
    0,
  );
  const today = new Date().toISOString().slice(0, 10);
  function priceOn(day: string) {
    const total = previewStayPrice(hotel, room, { ...stay, checkIn: day }).total;
    return perPerson ? Math.round(total / guests) : total;
  }
  const price = priceOn(stay.checkIn);
  const unit = perPerson ? ' pp' : ' total';
  const nights = stay.nights + (stay.nights === 1 ? ' night' : ' nights');
  const comparableDays = Array.from({ length: 7 }, (_, i) => addNights(stay.checkIn, i - 3)).filter(
    (day) => day >= today && day <= '2099-12-31',
  );
  const cheapest = comparableDays.reduce(
    (lowest, day) => (priceOn(day) < priceOn(lowest) ? day : lowest),
    stay.checkIn,
  );
  const stayDates = previewHotelDates(stay, flight);
  const total = previewStayPrice(hotel, room, stay).total;
  const boards = [...new Set(hotel.rooms.map((option) => option.board))];
  const firstAirport = searchAirports[0] ?? 'any';
  const draft: HolidaySearchDraft = {
    destination: hotel.destination,
    checkIn: stay.checkIn,
    checkOut: stayDates.checkOut,
    nights: stay.nights,
    airport: canonicalSampleAirport[firstAirport],
    additionalAirports: searchAirports
      .slice(1)
      .filter((airport) => airport !== 'any')
      .map((airport) => canonicalSampleAirport[airport]),
    rooms: stay.rooms,
    flexibility: stay.flexibility ?? 0,
  };
  function updateStay(next: PreviewStay, extras: Record<string, string> = {}) {
    updateShoppingUrl(
      previewHref(window.location.pathname, next, {
        ...context,
        room: room.id,
        priceView: perPerson ? 'perPerson' : 'total',
        searchAirports: searchAirports.join(','),
        ...extras,
      }),
    );
  }
  function applyTrip(next: HolidaySearchDraft) {
    const codes = [next.airport, ...(next.additionalAirports ?? [])].map(sampleAirport);
    const [origin, ...others] = codes;
    if (!origin || others.some((airport) => !airport || airport === 'any')) return;
    const airportsChanged = codes.join(',') !== searchAirports.join(',');
    updateStay(
      {
        ...stay,
        nights: next.nights,
        rooms: next.rooms,
        ...(airportsChanged
          ? {
              departureAirport: origin,
              additionalAirports: others.filter(
                (airport) => airport !== undefined && airport !== 'any',
              ),
            }
          : {}),
      },
      { searchAirports: codes.join(',') },
    );
  }
  function selectDay(day: string) {
    updateStay({ ...stay, checkIn: day, exampleDeparture: undefined });
  }
  function dayNote(day: string) {
    if (day === stay.checkIn) return previewMoney(price);
    const delta = priceOn(day) - price;
    return (delta < 0 ? '−' : '+') + previewMoney(Math.abs(delta));
  }
  return (
    <>
      <div className={styles.layout}>
        <div className={styles.hotelColumn}>
          {hotelCard}
          <HolidayTripEditor
            draft={draft}
            departure={stay.checkIn}
            mode="preview"
            board={boards.includes(context.dealBoard ?? '') ? context.dealBoard! : ''}
            boardOptions={boards}
            onApply={applyTrip}
            onBoardChange={(board) => {
              const choice = hotel.rooms.find((option) => option.board === board) ?? room;
              updateStay(stay, { room: choice.id, dealBoard: board });
            }}
          />
        </div>
        <div className={styles.dateColumn}>
          {comparableDays.length > 1 && (
            <div className={styles.comparison}>
              <CalendarDays size={29} aria-hidden="true" />
              <div>
                <strong>
                  {cheapest === stay.checkIn ? 'Lowest nearby price' : 'A lower price nearby'}
                </strong>
                <p>
                  {cheapest === stay.checkIn ? (
                    'Your departure has the lowest sample price within three days either side.'
                  ) : (
                    <>
                      <button type="button" onClick={() => selectDay(cheapest)}>
                        {travelDate(cheapest)}
                      </button>{' '}
                      saves {previewMoney(price - priceOn(cheapest))}
                      {unit}.
                    </>
                  )}
                </p>
              </div>
            </div>
          )}
          <section className={styles.dates} aria-label="Choose your departure date">
            <h2 aria-live="polite">
              {travelDate(stay.checkIn)} · {nights} · {previewMoney(price)}
              {unit}
            </h2>
            <HolidayDepartureCalendar
              key={stay.checkIn.slice(0, 7)}
              selected={stay.checkIn}
              initialMonth={stay.checkIn.slice(0, 7)}
              nights={stay.nights}
              checkoutDay={stayDates.checkOut}
              min={today}
              max="2099-12-31"
              onSelect={selectDay}
              dayNote={dayNote}
              isCheapest={(day) =>
                comparableDays.includes(day) && priceOn(day) === priceOn(cheapest)
              }
            />
            <div className={styles.calendarFooter}>
              <CalendarPriceToggle
                perPerson={perPerson}
                onChange={(value) => updateStay(stay, { priceView: value ? 'perPerson' : 'total' })}
              />
              <span className={styles.legend}>Lowest nearby price</span>
              <p>Sample prices show the difference from your selected departure.</p>
            </div>
          </section>
        </div>
        <aside className={styles.summary} aria-labelledby="deal-summary-heading">
          <h2 id="deal-summary-heading">Your holiday</h2>
          <div className={styles.summaryBody}>
            <h3>{hotel.name}</h3>
            <p>
              {travelDate(stay.checkIn)} ({nights}){stay.exampleDeparture ? ' · Example date' : ''}
            </p>
            <p>{room.board}</p>
            <p className={styles.stayDates}>
              Hotel stay · {travelDate(stayDates.checkIn)} – {travelDate(stayDates.checkOut)}
            </p>
            <section className={styles.itinerary} aria-label="Your sample return flights">
              <SampleFlightLeg leg={flight.outbound} airline={flight.airline} compact />
              <SampleFlightLeg leg={flight.inbound} airline={flight.airline} inbound compact />
              <a href="#alternative-flights">
                <Pencil size={16} aria-hidden="true" />
                Change flights
              </a>
            </section>
            <p className={styles.guestCount}>
              <Users size={16} aria-hidden="true" />
              {guests} {guests === 1 ? 'guest' : 'guests'} · {stay.rooms.length}{' '}
              {stay.rooms.length === 1 ? 'room' : 'rooms'}
            </p>
            {room.refundable && (
              <p className={styles.flexible}>
                <ShieldCheck size={15} aria-hidden="true" />
                Refundable room
              </p>
            )}
            <section className={styles.breakdown} aria-label="Sample price breakdown">
              <h3>Price breakdown</h3>
              <div>
                <span>Total sample price</span>
                <strong>{previewMoney(total)} total</strong>
              </div>
              <div>
                <span>Price per person</span>
                <strong>{previewMoney(Math.round(total / guests))} pp</strong>
              </div>
            </section>
            <a className={styles.continue} href="#holiday-rooms" aria-label="Continue to rooms">
              Continue <ChevronRight size={17} aria-hidden="true" />
            </a>
          </div>
        </aside>
      </div>
      <SampleAlternativeFlights
        key={searchAirports.join(',')}
        hotel={hotel}
        room={room}
        stay={stay}
        searchAirports={searchAirports}
        perPerson={perPerson}
        onStayChange={updateStay}
        onContinue={(next) => {
          updateStay(next);
          const rooms = document.getElementById('holiday-rooms');
          rooms?.focus({ preventScroll: true });
          rooms?.scrollIntoView({ block: 'start' });
        }}
      />
      {roomSection}
    </>
  );
}
