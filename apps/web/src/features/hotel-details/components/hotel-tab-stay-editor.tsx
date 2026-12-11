'use client';

import { hotelSearchRequestSchema, type RoomOccupancy } from '@hotel/contracts';
import { CalendarDays, Moon, Utensils } from 'lucide-react';
import { useState } from 'react';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { publicEnvironment } from '@/config/env';
import { HolidayDepartureCalendar } from '@/features/holidays/holiday-departure-calendar';
import { boardLabel } from '@/features/hotel-details/utils/board-label';
import { PreviewGuestsPicker } from '@/features/hotel-search/components/preview-guests-picker';
import { formatDate } from '@/lib/format-date';
import { useSitePreferences } from '@/providers/site-preferences-provider';

import styles from './hotel-tab-stay-editor.module.css';

export type HotelTabStay = {
  checkIn: string;
  nights: number;
  rooms: RoomOccupancy[];
  board: string;
};

export type HotelTabStayEditorProps = HotelTabStay & {
  boardOptions: readonly string[];
  today: string;
  maxCheckIn?: string;
  maxNights?: number;
  onChange: (stay: HotelTabStay) => void;
};

export function HotelTabStayEditor({
  checkIn,
  nights,
  rooms,
  board,
  today,
  maxCheckIn = '9998-12-31',
  maxNights = publicEnvironment.maxStayNights,
  boardOptions,
  onChange,
}: HotelTabStayEditorProps) {
  const { locale } = useSitePreferences();
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [guestDraft, setGuestDraft] = useState<RoomOccupancy[] | null>(null);
  const stay = { checkIn, nights, rooms, board };
  const date =
    checkIn && hotelSearchRequestSchema.shape.checkIn.safeParse(checkIn).success ? checkIn : '';
  const weekday =
    date &&
    new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(date));
  const dateLabel = date ? weekday + ' ' + formatDate(date, locale) : 'Choose check-in date';
  return (
    <div className={styles.controls} role="group" aria-label="Edit hotel stay">
      <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
        <PopoverTrigger asChild>
          <button
            id="hotel-stay-dates"
            type="button"
            className={styles.control}
            aria-label={'Check-in date, ' + dateLabel}
          >
            <CalendarDays size={18} aria-hidden="true" />
            {dateLabel}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className={styles.calendar} aria-label="Choose check-in date">
          <HolidayDepartureCalendar
            selected={date}
            initialMonth={(date || today).slice(0, 7)}
            min={today}
            max={maxCheckIn}
            nights={nights}
            locale={locale}
            onSelect={(day) => {
              setCalendarOpen(false);
              if (day !== checkIn) onChange({ ...stay, checkIn: day });
            }}
          />
        </PopoverContent>
      </Popover>
      <label className={styles.control}>
        <Moon size={18} aria-hidden="true" />
        <span aria-hidden="true">
          {nights} {nights === 1 ? 'night' : 'nights'}
        </span>
        <select
          aria-label="Number of nights"
          value={nights}
          onChange={(event) => onChange({ ...stay, nights: Number(event.target.value) })}
        >
          {Array.from({ length: maxNights }, (_, index) => index + 1).map((count) => (
            <option key={count} value={count}>
              {count} {count === 1 ? 'night' : 'nights'}
            </option>
          ))}
        </select>
      </label>
      <label className={styles.control}>
        <Utensils size={18} aria-hidden="true" />
        <span className={board ? styles.boardChip : undefined} aria-hidden="true">
          {boardLabel(board) || 'Any board basis'}
        </span>
        <select
          aria-label="Board basis"
          value={board}
          onChange={(event) => onChange({ ...stay, board: event.target.value })}
        >
          <option value="">Any board basis</option>
          {board && !boardOptions.includes(board) && (
            <option disabled value={board}>
              {boardLabel(board)}
            </option>
          )}
          {boardOptions.map((name) => (
            <option key={name} value={name}>
              {boardLabel(name)}
            </option>
          ))}
        </select>
      </label>
      <div className={styles.guests}>
        <PreviewGuestsPicker
          compact
          rooms={guestDraft ?? rooms}
          onChange={setGuestDraft}
          packagePicker={{
            open: guestDraft !== null,
            onOpenChange(open) {
              if (open) {
                setGuestDraft(rooms);
                return;
              }
              setGuestDraft(null);
              if (
                guestDraft &&
                JSON.stringify(guestDraft) !== JSON.stringify(rooms) &&
                hotelSearchRequestSchema.shape.rooms.safeParse(guestDraft).success
              )
                onChange({ ...stay, rooms: guestDraft });
            },
          }}
        />
      </div>
    </div>
  );
}
