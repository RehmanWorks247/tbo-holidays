'use client';

import { MapPin, Moon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';

import { HotelDestinationPicker } from '@/features/hotel-search/components/hotel-destination-picker';
import { PreviewGuestsPicker } from '@/features/hotel-search/components/preview-guests-picker';
import styles from '@/features/hotel-search/components/preview-search-form.module.css';

import {
  changeDeparture,
  changeDepartureMonth,
  type HolidaySearchDraft,
  packageSearchTarget,
} from './holiday-search-draft';
import { PackageAirportPicker } from './package-airport-picker';
import { PackageDeparturePicker } from './package-departure-picker';

export function PackageSearchForm({
  draft,
  onChange,
}: {
  draft: HolidaySearchDraft;
  onChange: (draft: HolidaySearchDraft) => void;
}) {
  const id = useId();
  const router = useRouter();
  const [datesOpen, setDatesOpen] = useState(false);
  const [guestsOpen, setGuestsOpen] = useState(false);
  const [error, setError] = useState('');
  const today = new Date().toISOString().slice(0, 10);
  function change(patch: Partial<HolidaySearchDraft>) {
    onChange({ ...draft, ...patch });
    setError('');
  }
  return (
    <form
      data-package-search
      className={styles.packageForm + ' ' + styles.holidaySurface}
      lang="en"
      aria-label="Search flights and hotels"
      onSubmit={(event) => {
        event.preventDefault();
        const result = packageSearchTarget(draft, today);
        if (result.error !== undefined) {
          setError(result.error);
          if (result.field === 'date') setDatesOpen(true);
          else if (result.field === 'rooms') setGuestsOpen(true);
          else document.getElementById(id + '-destination')?.focus();
          return;
        }
        router.push(result.href);
      }}
    >
      <div data-field="destination" className={styles.destinationField}>
        <label htmlFor={id + '-destination'}>Destination or hotel name</label>
        <div className={styles.inputRow}>
          <MapPin size={19} aria-hidden="true" />
          <HotelDestinationPicker
            id={id + '-destination'}
            allowAnyDestination
            placeholder="Any destination"
            departureDate={draft.checkIn}
            purpose="package"
            value={{
              destination: draft.destination,
              hotelId: draft.hotelId,
              hotelName: draft.hotelName,
            }}
            initialLabel={
              [draft.hotelName, draft.destinationLabel, draft.destinationRegion]
                .filter(Boolean)
                .join(', ') || undefined
            }
            onResolve={(selection) => {
              if (
                (draft.hotelId || !draft.hotelName) &&
                draft.hotelId === selection.hotelId &&
                draft.destination === selection.destination &&
                (draft.destinationLabel !== selection.cityName ||
                  draft.hotelName !== selection.hotelName ||
                  (selection.countryCode && draft.destinationCountryCode !== selection.countryCode))
              ) {
                change({
                  destinationLabel: selection.cityName,
                  hotelName: selection.hotelName,
                  destinationCountryCode: selection.countryCode,
                });
              }
            }}
            onChange={(selection) =>
              change({
                destination: selection.destination,
                hotelId: selection.hotelId,
                destinationLabel: selection.cityName || selection.label || selection.destination,
                hotelName: selection.hotelName,
                destinationCountryCode: selection.countryCode,
                destinationRegion: selection.region,
              })
            }
          />
        </div>
      </div>
      <PackageAirportPicker
        destination={draft.destinationLabel || draft.destination}
        countryCode={draft.destinationCountryCode}
        mode="search"
        airport={draft.airport}
        additionalAirports={draft.additionalAirports}
        onChange={(airport, additionalAirports) => change({ airport, additionalAirports })}
      />
      <PackageDeparturePicker
        open={datesOpen}
        onOpenChange={setDatesOpen}
        today={today}
        departure={draft.checkIn}
        month={draft.departureMonth}
        flexibility={draft.flexibility}
        onDateChange={(date, flexibility) =>
          change({ ...changeDeparture(draft, date), flexibility })
        }
        onMonthChange={(month) => change(changeDepartureMonth(draft, month))}
      />
      <label data-field="nights" className={styles.nightsField}>
        <span className={styles.fieldLabel}>How long</span>
        <span className={styles.fieldValue}>
          <Moon size={18} aria-hidden="true" />
          <select
            aria-label="Number of nights"
            value={draft.nights}
            onChange={(e) => change(changeDeparture(draft, draft.checkIn, Number(e.target.value)))}
          >
            {Array.from({ length: 30 }, (_, i) => i + 1).map((n) => (
              <option value={n} key={n}>
                {n} {n === 1 ? 'night' : 'nights'}
              </option>
            ))}
          </select>
        </span>
      </label>
      <div data-field="guests" className="[&>button]:h-full [&>button]:w-full">
        <PreviewGuestsPicker
          rooms={draft.rooms}
          onChange={(rooms) => change({ rooms })}
          packagePicker={{ open: guestsOpen, onOpenChange: setGuestsOpen }}
        />
      </div>
      <button type="submit" data-field="submit" className={styles.searchButton}>
        Search
      </button>
      {error && (
        <p role="alert" className="col-span-full p-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
