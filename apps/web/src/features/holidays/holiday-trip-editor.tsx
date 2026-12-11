'use client';

import { holidayPlanSchema } from '@hotel/contracts';
import { ChevronDown, Moon, Utensils } from 'lucide-react';
import { useState } from 'react';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { boardLabel } from '@/features/hotel-details/utils/board-label';
import { PreviewGuestsPicker } from '@/features/hotel-search/components/preview-guests-picker';
import { updateShoppingUrl } from '@/lib/use-shopping-params';

import { editedHolidayDealParams, type HolidaySearchDraft } from './holiday-results-query';
import styles from './holiday-trip-editor.module.css';
import { addNights } from './itinerary';
import { PackageAirportPicker } from './package-airport-picker';

type EditorProps = {
  draft: HolidaySearchDraft;
  departure: string;
  board: string;
  boardOptions: string[];
  onBoardChange: (board: string) => void;
} & (
  | { mode?: 'search'; onApply?: undefined }
  | { mode: 'preview'; onApply: (next: HolidaySearchDraft) => void }
);

export function HolidayTripEditor(props: EditorProps) {
  const { draft, departure } = props;
  // Calendar changes and browser history both replace the editor's pending selections.
  const key = JSON.stringify([
    departure,
    draft.nights,
    draft.airport,
    draft.additionalAirports,
    draft.rooms,
  ]);
  return <TripFields key={key} {...props} />;
}

function TripFields({
  draft,
  departure,
  mode = 'search',
  onApply,
  board,
  boardOptions,
  onBoardChange,
}: EditorProps) {
  const [origins, setOrigins] = useState({
    airport: draft.airport,
    additionalAirports: draft.additionalAirports,
  });
  const [rooms, setRooms] = useState(draft.rooms);
  const [guestsOpen, setGuestsOpen] = useState(false);
  const [lengthOpen, setLengthOpen] = useState(false);
  const lengths = [
    ...new Set([...Array.from({ length: 16 }, (_, i) => i + 1), 21, 28, draft.nights]),
  ].sort((a, b) => a - b);
  function apply(change: Partial<HolidaySearchDraft>) {
    const next = {
      ...draft,
      ...change,
      checkIn: departure,
      checkOut: addNights(departure, change.nights ?? draft.nights),
      departureMonth: undefined,
      flexibility: 0 as const,
    };
    if (onApply) onApply(next);
    else {
      const params = editedHolidayDealParams(new URLSearchParams(window.location.search), next);
      updateShoppingUrl(window.location.pathname + '?' + params);
    }
  }
  return (
    <div aria-label="Edit holiday search" role="group" className={styles.editor}>
      <PackageAirportPicker
        mode={mode}
        destination={draft.destinationLabel || draft.destination}
        countryCode={draft.destinationCountryCode}
        {...origins}
        onChange={(airport, additionalAirports) => setOrigins({ airport, additionalAirports })}
        onDealClose={() => {
          if (
            draft.airport !== origins.airport ||
            (draft.additionalAirports ?? []).join(',') !==
              (origins.additionalAirports ?? []).join(',')
          )
            apply(origins);
        }}
      />
      <Popover open={lengthOpen} onOpenChange={setLengthOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={styles.duration}
            aria-label={'How long, ' + draft.nights + (draft.nights === 1 ? ' night' : ' nights')}
          >
            <Moon size={19} aria-hidden="true" />
            {draft.nights} {draft.nights === 1 ? 'night' : 'nights'}
            <ChevronDown size={15} aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent className={styles.lengthPanel} align="start" aria-label="How long">
          <h3>How long?</h3>
          <div className={styles.lengthGrid}>
            {lengths.map((nights) => (
              <button
                type="button"
                key={nights}
                aria-label={nights + (nights === 1 ? ' night' : ' nights')}
                aria-pressed={draft.nights === nights}
                onClick={() => {
                  setLengthOpen(false);
                  if (nights !== draft.nights) apply({ nights });
                }}
              >
                {nights}
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
      <label className={styles.select}>
        <Utensils size={19} aria-hidden="true" />
        <select
          aria-label="Board basis"
          value={board}
          onChange={(event) => onBoardChange(event.target.value)}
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
        <ChevronDown size={15} aria-hidden="true" />
      </label>
      <PreviewGuestsPicker
        compact
        rooms={rooms}
        onChange={setRooms}
        packagePicker={{
          open: guestsOpen,
          onOpenChange(open) {
            setGuestsOpen(open);
            if (open) return;
            if (!holidayPlanSchema.shape.rooms.safeParse(rooms).success) setRooms(draft.rooms);
            else if (JSON.stringify(rooms) !== JSON.stringify(draft.rooms)) apply({ rooms });
          },
        }}
      />
    </div>
  );
}
