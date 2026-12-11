'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';

import type { SiteLocale } from '@/lib/site-preferences';

import styles from './holiday-departure-calendar.module.css';
import { addNights } from './itinerary';

type CalendarProps = {
  selected: string;
  initialMonth: string;
  min: string;
  max: string;
  nights?: number;
  checkoutDay?: string;
  onSelect: (day: string) => void;
  onMonthChange?: (month: string) => void;
  dayNote?: (day: string) => string | undefined;
  isCheapest?: (day: string) => boolean;
  locale?: SiteLocale;
};

function shiftMonth(month: string, offset: number) {
  const date = new Date(month + '-01T12:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export function HolidayDepartureCalendar({
  selected,
  initialMonth,
  min,
  max,
  nights,
  checkoutDay,
  onSelect,
  onMonthChange,
  dayNote,
  isCheapest,
  locale = 'en-GB',
}: CalendarProps) {
  const checkout = checkoutDay ?? (nights && selected ? addNights(selected, nights) : selected);
  const firstMonth = min.slice(0, 7);
  const lastMonth = max.slice(0, 7);
  const [view, setView] = useState(initialMonth);
  function changeMonth(next: string) {
    setView(next);
    onMonthChange?.(next);
  }
  const month = view < firstMonth ? firstMonth : view > lastMonth ? lastMonth : view;
  const first = new Date(month + '-01T12:00:00Z');
  const offset = (first.getUTCDay() + 6) % 7;
  const length = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  const fullDate = new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'UTC' });
  return (
    <div className={styles.calendar} aria-label="Departure calendar" role="group">
      <div className={styles.navigation}>
        <button
          type="button"
          aria-label="Previous month"
          disabled={month <= firstMonth}
          onClick={() => changeMonth(shiftMonth(month, -1))}
        >
          <ChevronLeft size={19} aria-hidden="true" />
        </button>
        <input
          className={styles.monthPicker}
          aria-label="Departure calendar month"
          type="month"
          value={month}
          min={firstMonth}
          max={lastMonth}
          onChange={(event) => {
            const next = event.target.value;
            if (/^\d{4}-(0[1-9]|1[0-2])$/.test(next) && next >= firstMonth && next <= lastMonth)
              changeMonth(next);
          }}
        />
        <button
          type="button"
          aria-label="Next month"
          disabled={month >= lastMonth}
          onClick={() => changeMonth(shiftMonth(month, 1))}
        >
          <ChevronRight size={19} aria-hidden="true" />
        </button>
      </div>
      <div className={styles.days}>
        {Array.from({ length: 7 }, (_, index) => (
          <span className={styles.weekday} key={index}>
            {weekday.format(Date.UTC(2024, 0, 1 + index))}
          </span>
        ))}
        {Array.from({ length }, (_, index) => {
          const day = month + '-' + String(index + 1).padStart(2, '0');
          const disabled = day < min || day > max;
          const note = disabled ? undefined : dayNote?.(day);
          const cheapest = !disabled && isCheapest?.(day);
          return (
            <button
              type="button"
              key={day}
              disabled={disabled}
              style={index === 0 ? { gridColumnStart: offset + 1 } : undefined}
              data-in-stay={(day > selected && day <= checkout) || undefined}
              data-checkout={(day !== selected && day === checkout) || undefined}
              data-cheapest={cheapest || undefined}
              aria-pressed={day === selected}
              aria-label={[
                fullDate.format(new Date(day + 'T12:00:00Z')),
                note,
                cheapest && 'Cheapest',
              ]
                .filter(Boolean)
                .join(', ')}
              onClick={() => onSelect(day)}
            >
              <strong>{index + 1}</strong>
              {note && <small>{note}</small>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function CalendarPriceToggle({
  perPerson,
  onChange,
}: {
  perPerson: boolean;
  onChange: (perPerson: boolean) => void;
}) {
  return (
    <div className={styles.priceToggle} role="group" aria-label="Calendar price display">
      <button type="button" aria-pressed={perPerson} onClick={() => onChange(true)}>
        Per person
      </button>
      <button
        type="button"
        className={styles.track}
        role="switch"
        aria-label="Show total price"
        aria-checked={!perPerson}
        onClick={() => onChange(!perPerson)}
      >
        <span />
      </button>
      <button type="button" aria-pressed={!perPerson} onClick={() => onChange(false)}>
        Total price
      </button>
    </div>
  );
}
