'use client';

import type { HolidayPlan } from '@hotel/contracts';
import { format, parseISO } from 'date-fns';
import { enGB } from 'date-fns/locale';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { DayPicker } from 'react-day-picker';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import fields from '@/features/hotel-search/components/preview-search-form.module.css';

import { travelDate } from './itinerary';
import styles from './package-departure-picker.module.css';

type Flexibility = HolidayPlan['flexibility'];
const latestDate = '9998-12-31';

export function PackageDeparturePicker({
  open,
  onOpenChange,
  today,
  departure,
  month,
  flexibility,
  onDateChange,
  onMonthChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  today: string;
  departure: string;
  month?: string;
  flexibility: Flexibility;
  onDateChange: (date: string, flexibility: Flexibility) => void;
  onMonthChange: (month: string) => void;
}) {
  const [browsingMonth, setBrowsingMonth] = useState<Date>();
  const [choosingMonth, setChoosingMonth] = useState(false);
  const [browsingYear, setBrowsingYear] = useState<number>();
  const earliest = parseISO(today);
  const selected = departure >= today && departure <= latestDate ? parseISO(departure) : undefined;
  const monthMode = choosingMonth || Boolean(month);
  const year = browsingYear ?? Number((month || departure || today).slice(0, 4));
  function toggle(nextOpen: boolean) {
    setBrowsingMonth(undefined);
    setChoosingMonth(false);
    setBrowsingYear(undefined);
    onOpenChange(nextOpen);
  }
  function choose(date: string, flex = flexibility) {
    setBrowsingMonth(undefined);
    setChoosingMonth(false);
    onDateChange(date, flex);
  }
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <button type="button" data-field="date" className={fields.dateField}>
          <span className={fields.fieldLabel}>Departure date</span>
          <span className={fields.fieldValue}>
            <CalendarDays size={19} aria-hidden="true" />
            <span>
              {month
                ? format(parseISO(month + '-01'), 'MMM yyyy', { locale: enGB })
                : departure
                  ? travelDate(departure)
                  : 'Any date'}
              {departure && flexibility ? ' ±' + flexibility + ' days' : ''}
            </span>
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={styles.panel}
        aria-label="Choose your departure date"
        onCloseAutoFocus={(event) => {
          // Keep the next field focused if the traveller has already started typing in it.
          const focused = document.activeElement;
          if (
            focused &&
            focused !== document.body &&
            event.target instanceof HTMLElement &&
            !event.target.contains(focused)
          ) {
            event.preventDefault();
          }
        }}
        lang="en-GB"
        dir="ltr"
      >
        <div className={styles.modes} role="group" aria-label="Departure flexibility">
          <button
            type="button"
            aria-pressed={!monthMode && !flexibility}
            onClick={() => choose(departure, 0)}
          >
            Specific date
          </button>
          <button
            type="button"
            aria-pressed={!monthMode && Boolean(flexibility)}
            onClick={() => choose(departure, flexibility || 3)}
          >
            Flexible dates
          </button>
          <button type="button" aria-pressed={monthMode} onClick={() => setChoosingMonth(true)}>
            Whole month
          </button>
        </div>
        {monthMode ? (
          <div>
            <div className={styles.yearControls}>
              <button
                type="button"
                aria-label="Previous year"
                disabled={year <= earliest.getFullYear()}
                onClick={() => setBrowsingYear(year - 1)}
              >
                <ChevronLeft size={18} />
              </button>
              <strong aria-live="polite">{year}</strong>
              <button
                type="button"
                aria-label="Next year"
                disabled={year >= 9998}
                onClick={() => setBrowsingYear(year + 1)}
              >
                <ChevronRight size={18} />
              </button>
            </div>
            <div className={styles.monthGrid} role="group" aria-label="Departure month">
              {Array.from({ length: 12 }, (_, index) => {
                const value = year + '-' + String(index + 1).padStart(2, '0');
                return (
                  <button
                    type="button"
                    key={value}
                    disabled={value < today.slice(0, 7)}
                    aria-pressed={month === value}
                    onClick={() => onMonthChange(value)}
                  >
                    {format(parseISO(value + '-01'), 'MMMM', { locale: enGB })}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <>
            <DayPicker
              mode="single"
              required
              locale={enGB}
              today={earliest}
              selected={selected}
              month={browsingMonth ?? selected ?? earliest}
              onMonthChange={setBrowsingMonth}
              onSelect={(date) => choose(format(date, 'yyyy-MM-dd'))}
              startMonth={earliest}
              endMonth={parseISO(latestDate)}
              disabled={{ before: earliest }}
              className={styles.calendar}
            />
            <label className={styles.field}>
              Preferred departure date
              <input
                type="date"
                min={today}
                max={latestDate}
                value={departure}
                onChange={(event) => choose(event.target.value)}
              />
            </label>
            {Boolean(flexibility) && (
              <label className={styles.field}>
                Date flexibility
                <select
                  value={flexibility}
                  onChange={(event) => choose(departure, event.target.value === '7' ? 7 : 3)}
                >
                  <option value={3}>Up to 3 days either way</option>
                  <option value={7}>Up to 7 days either way</option>
                </select>
              </label>
            )}
          </>
        )}
        <div className={styles.actions}>
          <button
            type="button"
            onClick={() => {
              choose('', 0);
              toggle(false);
            }}
          >
            Any date
          </button>
          <button type="button" onClick={() => toggle(false)}>
            Done
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
