'use client';

import type { Hotel } from '@hotel/contracts';
import { BedDouble, Expand, Info } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { HolidayDealNavigation } from '@/features/holidays/holiday-deal-navigation';
import { HolidayHotelCard } from '@/features/holidays/holiday-hotel-card';
import { addNights } from '@/features/holidays/itinerary';
import { SampleHolidayDeal } from '@/features/holidays/sample-holiday-deal';
import { getPreviewFlight, previewHotelDates } from '@/features/hotel-search/data/preview-flights';
import {
  previewDealContext,
  type PreviewHotel,
  previewHref,
  previewResultsHref,
  type PreviewRoom,
  type PreviewStay,
  readPreviewStay,
} from '@/features/hotel-search/data/preview-hotels';
import { updateShoppingUrl, useShoppingParams } from '@/lib/use-shopping-params';
import { useSitePreferences } from '@/providers/site-preferences-provider';

import hotelTab from './hotel-details.module.css';
import { HotelTabInformation } from './hotel-tab-information';
import { type HotelTabStay, HotelTabStayEditor } from './hotel-tab-stay-editor';
import styles from './preview-hotel-details.module.css';
import { PreviewRoomOption } from './preview-room-option';

function SampleRoomPhoto({ room }: { room: PreviewRoom }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className={styles.roomPhoto}
          aria-label={'View room photo for ' + room.name}
        >
          <Image src={room.image} alt="" fill sizes="(max-width: 720px) 90vw, 160px" />
          <Expand size={17} aria-hidden="true" />
        </button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{room.name}</DialogTitle>
        <DialogDescription>Illustrative room photo</DialogDescription>
        <Image
          src={room.image}
          alt={'Illustrative interior for ' + room.name}
          width={800}
          height={540}
          className={styles.photoDetail}
        />
      </DialogContent>
    </Dialog>
  );
}

function SampleRoomList({
  hotel,
  stay,
  rooms,
  context,
}: {
  hotel: PreviewHotel;
  stay: PreviewStay;
  rooms: PreviewRoom[];
  context: Record<string, string>;
}) {
  const hotelOnly = stay.product === 'hotel';
  const [limit, setLimit] = useState(3);
  const visible = hotelOnly ? rooms.slice(0, limit) : rooms;
  const adults = stay.rooms.reduce((total, room) => total + room.adults, 0);
  const children = stay.rooms.reduce((total, room) => total + room.childrenAges.length, 0);
  const guestSummary =
    adults +
    (adults === 1 ? ' Adult' : ' Adults') +
    (children ? ', ' + children + (children === 1 ? ' Child' : ' Children') : '');
  return (
    <section
      className={styles.roomSection}
      id={hotelOnly ? 'rooms' : 'holiday-rooms'}
      tabIndex={-1}
      aria-labelledby="preview-room-heading"
    >
      <div className={styles.roomHeading}>
        <BedDouble size={hotelOnly ? 36 : 28} strokeWidth={1.5} aria-hidden="true" />
        <h2 id="preview-room-heading">Choose room and board basis</h2>
      </div>
      <p className={styles.occupancy}>
        {stay.rooms.length === 1
          ? 'Room 1 (' + guestSummary + ')'
          : stay.rooms.length + ' rooms (' + guestSummary + ')'}
      </p>
      <div className={styles.roomList}>
        {visible.map((room) => {
          const option = (
            <PreviewRoomOption
              key={room.id}
              room={room}
              hotel={hotel}
              stay={stay}
              context={context}
            />
          );
          return hotelOnly ? (
            <div key={room.id} className={styles.hotelOption}>
              <SampleRoomPhoto room={room} />
              {option}
            </div>
          ) : (
            option
          );
        })}
      </div>
      {visible.length < rooms.length && (
        <button type="button" className={styles.more} onClick={() => setLimit(limit + 3)}>
          Show more
        </button>
      )}
      <p className={styles.priceNote}>
        <Info size={16} aria-hidden="true" /> Sample room prices are for illustration. Your dates
        and guests carry through to the next step.
      </p>
    </section>
  );
}

export function PreviewHotelDetails({ hotel }: { hotel: PreviewHotel }) {
  const product = useSearchParams().get('product');
  return <PreviewStayDetails key={product} hotel={hotel} />;
}

function PreviewStayDetails({ hotel }: { hotel: PreviewHotel }) {
  const params = useShoppingParams();
  const { locale } = useSitePreferences();
  const stay = readPreviewStay(params);
  const context = previewDealContext(params);
  const resultsHref = previewResultsHref(stay, context.returnSearch);
  const backLabel =
    context.returnSearch !== undefined ? 'Back to holiday results' : 'Back to hotels';
  const flight = getPreviewFlight(hotel, stay);
  const dates = previewHotelDates(stay, flight);
  const boards = [...new Set(hotel.rooms.map((room) => room.board))];
  const board = context.dealBoard && boards.includes(context.dealBoard) ? context.dealBoard : '';
  const filteredRooms = board ? hotel.rooms.filter((room) => room.board === board) : hotel.rooms;
  const selectedRoom = filteredRooms.find((room) => room.id === params.get('room'));
  const rooms = selectedRoom
    ? [selectedRoom, ...filteredRooms.filter((room) => room.id !== selectedRoom.id)]
    : filteredRooms;
  if (stay.product === 'hotel-flights' && !flight) {
    return (
      <div className={styles.page}>
        <h1>No sample flights match this stay</h1>
        <Link href={resultsHref}>Change sample flights</Link>
      </div>
    );
  }
  const property: Hotel = {
    id: hotel.id,
    name: hotel.name,
    city: hotel.location.split(' · ')[0],
    starRating: hotel.stars,
    description: hotel.description,
    images: hotel.images.length ? hotel.images : [hotel.image],
    facilities: hotel.facilities,
    source: 'mock',
    reviewScore: hotel.reviewScore,
    reviewCount: hotel.reviewCount,
  };
  const path = '/preview/hotels/' + hotel.id;
  const tabContext = selectedRoom ? { ...context, room: selectedRoom.id } : context;
  const roomSection = (
    <SampleRoomList key={board} hotel={hotel} stay={stay} context={context} rooms={rooms} />
  );
  if (flight && rooms[0]) {
    return (
      <div className={styles.page + ' ' + styles.dealPage} lang="en" dir="ltr">
        <HolidayDealNavigation
          resultsHref={resultsHref}
          backLabel={backLabel}
          hotelHref={previewHref(
            path,
            { ...stay, product: 'hotel', checkIn: dates.checkIn },
            tabContext,
          )}
        />
        <SampleHolidayDeal
          hotel={hotel}
          context={context}
          hotelCard={<HolidayHotelCard hotel={property} />}
          roomSection={roomSection}
          room={rooms[0]}
          stay={stay}
          flight={flight}
        />
      </div>
    );
  }

  const packageStay: PreviewStay = { ...stay, product: 'hotel-flights' };
  const offset = getPreviewFlight(hotel, packageStay)?.outbound.arrivalDayOffset ?? 0;
  const packageHref = previewHref(
    path,
    { ...packageStay, checkIn: addNights(stay.checkIn, -offset) },
    tabContext,
  );
  function apply(next: HotelTabStay) {
    const extras = { ...context };
    if (next.board) extras.dealBoard = next.board;
    else delete extras.dealBoard;
    if (selectedRoom && (!next.board || selectedRoom.board === next.board))
      extras.room = selectedRoom.id;
    updateShoppingUrl(
      previewHref(
        path,
        {
          ...stay,
          checkIn: next.checkIn,
          nights: next.nights,
          rooms: next.rooms,
          ...(next.checkIn !== stay.checkIn
            ? { exampleDeparture: undefined, preferredDeparture: undefined, flexibility: undefined }
            : {}),
        },
        extras,
      ),
    );
  }
  return (
    <div className={hotelTab.page} data-hotel-results lang="en">
      <div className={hotelTab.inner}>
        <HolidayDealNavigation
          resultsHref={resultsHref}
          backLabel={backLabel}
          packageHref={packageHref}
        />
        <div className={hotelTab.columns}>
          <div className={hotelTab.rail}>
            <HolidayHotelCard hotel={property} locale={locale} inlineInformation />
            <HotelTabStayEditor
              checkIn={stay.checkIn}
              nights={stay.nights}
              rooms={stay.rooms}
              board={board}
              today={new Date().toISOString().slice(0, 10)}
              maxCheckIn="2099-12-31"
              maxNights={30}
              boardOptions={boards}
              onChange={apply}
            />
          </div>
          <div className={styles.hotelPanel}>{roomSection}</div>
        </div>
      </div>
      <HotelTabInformation hotel={property} locale={locale} />
    </div>
  );
}
