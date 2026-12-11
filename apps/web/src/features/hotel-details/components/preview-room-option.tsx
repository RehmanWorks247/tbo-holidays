import {
  BedDouble,
  Check,
  ChevronDown,
  CircleHelp,
  CreditCard,
  ShieldCheck,
  Utensils,
  Wifi,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';

import { previewStayPrice } from '@/features/hotel-search/data/preview-flights';
import {
  type PreviewHotel,
  previewHref,
  previewMoney,
  type PreviewRoom,
  type PreviewStay,
} from '@/features/hotel-search/data/preview-hotels';

import styles from './preview-room-option.module.css';

type PreviewRoomOptionProps = {
  room: PreviewRoom;
  hotel: PreviewHotel;
  stay: PreviewStay;
  context: Record<string, string>;
};

/** A presentational offer; the preview never reserves inventory or creates a quote. */
export function PreviewRoomOption({ room, hotel, stay, context }: PreviewRoomOptionProps) {
  const price = previewStayPrice(hotel, room, stay);
  return (
    <article className={styles.card} aria-label={room.name} lang="en">
      <div className={styles.room}>
        <h3>{room.name}</h3>
        <details className={styles.facilities}>
          <summary>
            <span>
              <BedDouble size={17} aria-hidden="true" /> Facilities
            </span>
            <ChevronDown size={15} aria-hidden="true" />
          </summary>
          <div className={styles.facilityContent}>
            <Image
              src={room.image}
              alt="Illustrative room interior"
              width={280}
              height={176}
              sizes="(max-width: 600px) 80vw, 220px"
            />
            <ul>
              <li>
                <Wifi size={15} aria-hidden="true" /> Wi-Fi
              </li>
              <li>
                <Check size={15} aria-hidden="true" /> Private bathroom
              </li>
              <li>
                <Check size={15} aria-hidden="true" /> Air conditioning
              </li>
            </ul>
            <p>Illustrative room facilities.</p>
          </div>
        </details>
      </div>

      <div className={styles.terms}>
        <p className={styles.board}>
          <Utensils size={18} aria-hidden="true" />
          <span>{room.board}</span>
        </p>
        <details className={styles.policy}>
          <summary>
            <ShieldCheck size={17} aria-hidden="true" />
            <span>{room.refundable ? 'Refundable room' : 'Non-refundable'}</span>
            <CircleHelp size={14} aria-hidden="true" />
          </summary>
          <p>
            {room.refundable
              ? 'Sample flexible rate. Cancellation deadlines and any charges will be confirmed with live rates.'
              : 'Sample non-refundable rate. Cancellation or changes would incur the full room cost.'}
          </p>
        </details>
        <p className={room.refundable ? styles.flexible : styles.payment}>
          {room.refundable ? (
            <ShieldCheck size={19} aria-hidden="true" />
          ) : (
            <CreditCard size={19} aria-hidden="true" />
          )}
          <span>
            {room.refundable
              ? 'A little more flexibility for your plans'
              : 'Sample non-refundable hotel rate'}
          </span>
        </p>
      </div>

      <div className={styles.selection}>
        <p className={styles.price}>
          <strong>{previewMoney(price.total)}</strong> total
          <span>
            {stay.product === 'hotel-flights' ? 'Hotel and return flights' : 'Hotel stay'}
          </span>
        </p>
        <Link
          className={styles.continue}
          href={previewHref('/preview/checkout', stay, {
            ...context,
            hotel: hotel.id,
            room: room.id,
          })}
          aria-label={`Continue with ${room.name}, ${room.board}, ${room.refundable ? 'flexible' : 'non-refundable'}`}
        >
          Continue
        </Link>
        <span className={styles.priceNote}>
          {stay.nights} {stay.nights === 1 ? 'night' : 'nights'} · {stay.rooms.length}{' '}
          {stay.rooms.length === 1 ? 'room' : 'rooms'} · sample price
        </span>
      </div>
    </article>
  );
}
