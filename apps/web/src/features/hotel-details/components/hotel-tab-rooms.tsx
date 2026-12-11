'use client';

import {
  formatMinorAmount,
  type Hotel,
  type HotelRate,
  type HotelRoomType,
  type HotelSearchRequest,
} from '@hotel/contracts';
import {
  BedDouble,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Expand,
  ListChecks,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { publicEnvironment } from '@/config/env';
import { BookingTerms } from '@/features/checkout/components/booking-terms';
import { useExpiredHotelQuote } from '@/features/checkout/utils/hotel-checkout-state';
import { HotelPhoto } from '@/features/hotel-details/components/hotel-photo';
import { boardLabel } from '@/features/hotel-details/utils/board-label';
import { HotelStagingNotice } from '@/features/hotel-search/components/hotel-staging-notice';
import { formatMoney } from '@/lib/format-money';
import type { SiteLocale } from '@/lib/site-preferences';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { ApiError } from '@/services/api/api-client';

import styles from './hotel-tab-rooms.module.css';

export type HotelTabRoomsProps = {
  hotel: Hotel;
  rates: HotelRate[];
  checkIn: string;
  checkOut: string;
  rooms: HotelSearchRequest['rooms'];
  board: string;
  nationality: string;
  loading: boolean;
  error?: Error | null;
  isMock: boolean;
  onRetry: () => void;
  onNationality: (nationality: string) => void;
  returnTo: string;
  addFlightsHref: (rate: HotelRate) => string;
  onAcceptCurrency?: (currency: HotelSearchRequest['currency']) => void;
};

export function RoomPhotos({
  photos,
  index,
  roomName,
  hotelName,
}: {
  photos: string[];
  index: number;
  roomName: string;
  hotelName?: string;
}) {
  const cover = photos.length ? index % photos.length : 0;
  const [photo, setPhoto] = useState(cover);
  const selected = photos[photo] ?? photos[cover];
  const caption = hotelName ? 'Hotel photo' : 'Room photo';
  const title = hotelName || roomName;
  if (!selected)
    return (
      <div className={styles.noPhoto}>
        <BedDouble size={32} aria-hidden="true" />
        <span>Photo unavailable</span>
      </div>
    );
  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) setPhoto(cover);
      }}
    >
      <DialogTrigger asChild>
        <button
          type="button"
          className={styles.photo}
          aria-label={'View ' + caption.toLowerCase() + 's for ' + roomName}
        >
          <HotelPhoto
            src={photos[cover]!}
            alt={title}
            fill
            sizes="(max-width: 580px) 42vw, 215px"
            unoptimized={!photos[cover]!.startsWith('/images/')}
          />
          <span className={styles.expand}>
            <Expand size={15} aria-hidden="true" />
          </span>
          <span className={styles.photoLabel}>
            {hotelName ? 'Hotel photo · ' : ''}
            {cover + 1}/{photos.length}
          </span>
        </button>
      </DialogTrigger>
      <DialogContent className={styles.dialog}>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{caption}s</DialogDescription>
        <div className={styles.largePhoto}>
          <HotelPhoto
            src={selected}
            alt={title + ' · ' + caption.toLowerCase() + ' ' + (photo + 1)}
            fill
            sizes="(max-width: 720px) 90vw, 680px"
            unoptimized={!selected.startsWith('/images/')}
          />
        </div>
        {photos.length > 1 && (
          <div className={styles.photoControls}>
            <button
              type="button"
              aria-label="Previous photo"
              onClick={() => setPhoto((n) => (n + photos.length - 1) % photos.length)}
            >
              <ChevronLeft />
            </button>
            <span aria-live="polite">
              {photo + 1} / {photos.length}
            </span>
            <button
              type="button"
              aria-label="Next photo"
              onClick={() => setPhoto((n) => (n + 1) % photos.length)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Facilities({
  roomName,
  roomTypes,
  hotel,
  amenities = [],
}: {
  roomName: string;
  roomTypes: HotelRoomType[];
  hotel: Hotel;
  amenities?: string[];
}) {
  const facilities = amenities.length ? amenities : hotel.facilities;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className={styles.facilities}>
          <ListChecks size={15} aria-hidden="true" /> Facilities
        </button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Room details and facilities</DialogTitle>
        <DialogDescription>{roomName}</DialogDescription>
        {roomTypes.map((type) => (
          <div key={type.key} className={styles.roomDescription}>
            {roomTypes.length > 1 && <h3>{type.name}</h3>}
            {type.size && <p>Room size · {type.size}</p>}
            {type.description && (
              <p lang="und" dir="auto">
                {type.description}
              </p>
            )}
          </div>
        ))}
        {facilities.length ? (
          <>
            <h3 className={styles.facilityHeading}>
              {amenities.length ? 'Room facilities' : 'Hotel facilities'}
            </h3>
            <ul className={styles.amenityList}>
              {[...new Set(facilities)].map((name) => (
                <li key={name}>
                  <Check size={16} aria-hidden="true" />
                  <span lang="und" dir="auto">
                    {name}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className={styles.dialogText}>Facility details are unavailable for this property.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function RoomCheckoutAction({
  rate,
  isMock,
  returnTo,
  onRetry,
}: Pick<HotelTabRoomsProps, 'isMock' | 'returnTo' | 'onRetry'> & { rate: HotelRate }) {
  const expired = useExpiredHotelQuote(rate.expiresAt);
  const roomName = rate.terms?.roomNames.join(' + ') || rate.roomName;
  const stagingDisabled =
    publicEnvironment.hotelSupplierEnvironment === 'staging' &&
    !publicEnvironment.hotelStagingCheckout;
  return isMock || stagingDisabled ? (
    <button type="button" className={styles.continue} disabled>
      {isMock ? 'Sample rate — booking unavailable' : 'Booking disabled in staging'}
    </button>
  ) : expired ? (
    <button type="button" className={styles.continue} onClick={onRetry}>
      Refresh expired rate
    </button>
  ) : (
    <Link
      className={styles.continue}
      prefetch={false}
      href={'/checkout?' + new URLSearchParams({ rateId: rate.rateId, returnTo, check: '1' })}
      aria-label={'Continue with ' + roomName}
    >
      Continue
    </Link>
  );
}

function RoomCard({
  hotel,
  rate,
  index,
  nights,
  locale,
  isMock,
  returnTo,
  addFlightsHref,
  onRetry,
}: Pick<HotelTabRoomsProps, 'hotel' | 'isMock' | 'returnTo' | 'addFlightsHref' | 'onRetry'> & {
  rate: HotelRate;
  index: number;
  nights: number;
  locale: SiteLocale;
}) {
  const expired = useExpiredHotelQuote(rate.expiresAt);
  const roomName = rate.terms?.roomNames.join(' + ') || rate.roomName;
  const roomTypes = [...new Set(rate.roomTypeKeys)].flatMap(
    (key) => hotel.roomTypes?.find((type) => type.key === key) ?? [],
  );
  const photos = [...new Set(roomTypes.flatMap((type) => type.images))];
  const supplements =
    rate.terms?.supplements.filter((charge) => charge.payment === 'at-property') ?? [];
  const nightly =
    nights > 0 && Number.isInteger(nights)
      ? formatMinorAmount(Math.round(rate.price.totalAmount / nights), rate.price.currency, locale)
      : undefined;
  return (
    <article
      className={styles.option}
      aria-label={[roomName, rate.mealType].filter(Boolean).join(' · ')}
    >
      <RoomPhotos
        photos={photos.length ? photos : hotel.images}
        roomName={roomName}
        index={photos.length ? 0 : index}
        hotelName={photos.length ? undefined : hotel.name}
      />
      <div className={styles.identity}>
        {rate.mealType && (
          <span className={styles.board} lang="und" dir="auto">
            {boardLabel(rate.mealType)}
          </span>
        )}
        <h4 lang="und" dir="auto">
          {roomName}
        </h4>
        <Facilities
          hotel={hotel}
          roomName={roomName}
          roomTypes={roomTypes}
          amenities={rate.terms?.amenities}
        />
      </div>
      <div className={styles.terms}>
        <ul>
          <li>
            <Dialog>
              <DialogTrigger asChild>
                <button type="button" className={styles.policy}>
                  {rate.refundable ? 'Refundable room' : 'Non-refundable room'}{' '}
                  <CircleHelp size={14} aria-hidden="true" />
                </button>
              </DialogTrigger>
              <DialogContent className={styles.dialog}>
                <DialogTitle>Room and rate conditions</DialogTitle>
                <DialogDescription>{roomName}</DialogDescription>
                <BookingTerms
                  terms={rate.terms}
                  policies={rate.cancellationPolicies}
                  refundable={rate.refundable}
                  mealType={rate.mealType}
                  locale={locale}
                />
              </DialogContent>
            </Dialog>
          </li>
          {rate.terms?.withTransfers && <li>Transfers included</li>}
          {supplements.length > 0 && <li>Charges payable at the property</li>}
          {rate.terms?.inclusion && (
            <li className={styles.inclusion} lang="und" dir="auto">
              {rate.terms.inclusion}
            </li>
          )}
        </ul>
      </div>
      <div className={styles.selection}>
        <p className={styles.price}>
          {nightly && (
            <>
              <strong>{nightly}</strong> {nights === 1 ? 'per night' : 'avg. per night'} /{' '}
            </>
          )}
          <strong>{formatMoney(rate.price, locale)} total</strong>
        </p>
        <RoomCheckoutAction rate={rate} isMock={isMock} returnTo={returnTo} onRetry={onRetry} />
        {!isMock && !expired && (
          <Link className={styles.addFlights} prefetch={false} href={addFlightsHref(rate)}>
            Add flights
          </Link>
        )}
      </div>
    </article>
  );
}

function CatalogueRoom({
  room,
  hotel,
  index,
  unavailable,
}: {
  room: HotelRoomType;
  hotel: Hotel;
  index: number;
  unavailable: boolean;
}) {
  return (
    <article className={styles.option} aria-label={room.name}>
      <RoomPhotos
        photos={room.images.length ? room.images : hotel.images}
        roomName={room.name}
        index={room.images.length ? 0 : index}
        hotelName={room.images.length ? undefined : hotel.name}
      />
      <div className={styles.identity}>
        <h4 lang="und" dir="auto">
          {room.name}
        </h4>
        <Facilities hotel={hotel} roomName={room.name} roomTypes={[room]} />
      </div>
      <div className={styles.terms}>
        {room.size && <p>Room size · {room.size}</p>}
        {room.description && (
          <p className={styles.inclusion} lang="und" dir="auto">
            {room.description}
          </p>
        )}
      </div>
      <div className={styles.selection}>
        <p className={styles.noRate}>
          {unavailable ? 'No rate for this stay' : 'Price unavailable'}
        </p>
        <a
          className={styles.addFlights}
          href="#hotel-stay-dates"
          onClick={(event) => {
            const picker = document.getElementById('hotel-stay-dates');
            if (picker) {
              event.preventDefault();
              picker.focus();
              picker.click();
            }
          }}
        >
          Change dates
        </a>
      </div>
    </article>
  );
}

function RoomList(props: HotelTabRoomsProps) {
  const { locale } = useSitePreferences();
  const [visible, setVisible] = useState(3);
  const options = props.error
    ? []
    : props.rates
        .filter((rate) => !props.board || rate.mealType === props.board)
        .sort((a, b) => a.price.totalAmount - b.price.totalAmount);
  const nights = (Date.parse(props.checkOut) - Date.parse(props.checkIn)) / 86400000;
  const seen = new Set<string>();
  const catalogue =
    !props.error && props.rates.length
      ? []
      : [...(props.hotel.roomTypes ?? [])]
          .sort((a, b) => Number(b.images.length > 0) - Number(a.images.length > 0))
          .filter((room) => {
            const name = room.name.replace(/\s+/g, ' ').trim().toLowerCase();
            if (!name || seen.has(name)) return false;
            seen.add(name);
            return true;
          });
  if (props.error && !catalogue.length) return null;
  if (!options.length && !catalogue.length)
    return (
      <p className={styles.notice} role="status">
        {props.board && props.rates.length
          ? 'No rooms match this board basis. Change your board selection to see other options.'
          : 'No rooms are available for these dates and guests. Try another check-in date or length of stay.'}
      </p>
    );
  return (
    <>
      {catalogue.length > 0 && !props.error && (
        <p className={styles.partyNote} role="status">
          No prices for this stay. Explore the hotel’s room types or change your dates.
        </p>
      )}
      <div className={styles.options}>
        {catalogue.slice(0, visible).map((room, index) => (
          <CatalogueRoom
            key={room.key}
            room={room}
            hotel={props.hotel}
            index={index}
            unavailable={!props.error}
          />
        ))}
        {options.slice(0, visible).map((rate, index) => (
          <RoomCard
            key={rate.rateId}
            hotel={props.hotel}
            isMock={props.isMock}
            rate={rate}
            index={index}
            nights={nights}
            locale={locale}
            returnTo={props.returnTo}
            addFlightsHref={props.addFlightsHref}
            onRetry={props.onRetry}
          />
        ))}
      </div>
      {visible < options.length + catalogue.length && (
        <button type="button" className={styles.more} onClick={() => setVisible((n) => n + 3)}>
          Show more
        </button>
      )}
    </>
  );
}

export function HotelTabRooms(props: HotelTabRoomsProps) {
  const { rooms, loading, error, isMock, nationality, onAcceptCurrency } = props;
  const availableCurrency = error instanceof ApiError ? error.availableCurrency : undefined;
  return (
    <section id="rooms" className={styles.panel} aria-labelledby="hotel-room-options" lang="en">
      <h2 id="hotel-room-options">
        <BedDouble aria-hidden="true" /> Choose room and board basis
      </h2>
      <div className={styles.occupancy}>
        {rooms.map((room, index) => (
          <h3 key={index}>
            Room {index + 1} ({room.adults} {room.adults === 1 ? 'Adult' : 'Adults'}
            {room.childrenAges.length
              ? ', ' +
                room.childrenAges.length +
                (room.childrenAges.length === 1 ? ' Child' : ' Children')
              : ''}
            )
          </h3>
        ))}
      </div>
      {rooms.length > 1 && (
        <p className={styles.partyNote}>Each option includes all {rooms.length} rooms.</p>
      )}
      {isMock ? (
        <p className={styles.partyNote}>Sample room rates · Booking unavailable</p>
      ) : (
        publicEnvironment.hotelSupplierEnvironment === 'staging' && <HotelStagingNotice />
      )}
      {error && (
        <div className={styles.notice}>
          <RequestError error={error} />
          {availableCurrency && onAcceptCurrency ? (
            <button type="button" onClick={() => onAcceptCurrency(availableCurrency)}>
              Show room rates in {availableCurrency}
            </button>
          ) : (
            <button type="button" onClick={props.onRetry}>
              Try again
            </button>
          )}
        </div>
      )}
      {!nationality && !isMock ? (
        <form
          className={styles.nationality}
          onSubmit={(event) => {
            event.preventDefault();
            props.onNationality(
              String(new FormData(event.currentTarget).get('nationality')).toUpperCase(),
            );
          }}
        >
          <label>
            Lead guest nationality{' '}
            <input
              name="nationality"
              required
              pattern="[A-Za-z]{2}"
              maxLength={2}
              placeholder="e.g. GB"
              aria-label="Lead guest nationality (2-letter code)"
            />
          </label>
          <button type="submit" className={styles.more}>
            Check room rates
          </button>
        </form>
      ) : loading && !error ? (
        <div className={styles.loading} role="status">
          <p>Checking room availability…</p>
          <Skeleton className="h-40 rounded-lg" />
        </div>
      ) : (
        <RoomList
          {...props}
          key={JSON.stringify([
            props.hotel.id,
            props.checkIn,
            props.checkOut,
            rooms,
            props.board,
            props.nationality,
          ])}
        />
      )}
    </section>
  );
}
