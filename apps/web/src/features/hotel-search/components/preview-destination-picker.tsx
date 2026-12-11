'use client';

import { MapPin, Search, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';

import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { previewDestinations, previewHotels } from '@/features/hotel-search/data/preview-hotels';

import { DestinationOption } from './destination-option';
import styles from './preview-search-form.module.css';

type Suggestion = {
  id: string;
  name: string;
  subtitle: string;
  image?: string;
  location?: string;
  kind: 'destination' | 'hotel';
};

const normalize = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

export function PreviewDestinationPicker({
  value,
  onChange,
  onHotelSelect,
  departureDate,
}: {
  value: string;
  departureDate?: string;
  onChange: (destination: string) => void;
  onHotelSelect: (hotelId: string) => void;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const selected = previewDestinations.find((item) => item.id === value);
  const term = normalize(query);
  const suggestions: Suggestion[] = [
    ...(!term
      ? [
          {
            id: '',
            name: 'Any destination',
            subtitle: 'All sample destinations',
            kind: 'destination' as const,
          },
        ]
      : []),
    ...previewDestinations
      .filter((item) => !term || normalize(`${item.name} ${item.subtitle}`).includes(term))
      .slice(0, term ? 10 : 4)
      .map((item) => ({ ...item, location: item.name, kind: 'destination' as const })),
    ...previewHotels
      .filter((hotel) => !term || normalize(hotel.name + ' ' + hotel.location).includes(term))
      .slice(0, term ? 5 : 3)
      .map((hotel) => ({
        id: hotel.id,
        name: hotel.name,
        subtitle: hotel.location,
        location: previewDestinations.find((item) => item.id === hotel.destination)?.name,
        image: hotel.image,
        kind: 'hotel' as const,
      })),
  ];
  const activeIndex = Math.min(active, suggestions.length - 1);

  function choose(suggestion: Suggestion) {
    inputRef.current?.focus();
    setOpen(false);
    setQuery('');
    if (suggestion.kind === 'hotel') onHotelSelect(suggestion.id);
    else onChange(suggestion.id);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className={styles.destinationField}>
          <label htmlFor={id}>Destination or hotel name</label>
          <div className={styles.inputRow}>
            <MapPin size={20} aria-hidden="true" />
            <input
              ref={inputRef}
              id={id}
              name="destination"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={open}
              aria-controls={open ? `${id}-list` : undefined}
              aria-activedescendant={
                open && activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined
              }
              autoComplete="off"
              placeholder="Where to?"
              value={open ? query : (selected?.name ?? '')}
              onFocus={() => {
                setOpen(true);
                setQuery('');
                setActive(-1);
              }}
              onClick={() => {
                if (!open) {
                  setOpen(true);
                  setQuery('');
                  setActive(-1);
                }
              }}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(-1);
                setOpen(true);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  setOpen(true);
                  const direction = event.key === 'ArrowDown' ? 1 : -1;
                  if (!suggestions.length) return;
                  const next =
                    activeIndex < 0
                      ? direction > 0
                        ? 0
                        : suggestions.length - 1
                      : (activeIndex + direction + suggestions.length) % suggestions.length;
                  setActive(next);
                  document
                    .getElementById(`${id}-option-${next}`)
                    ?.scrollIntoView({ block: 'nearest' });
                } else if (event.key === 'Enter' && open) {
                  event.preventDefault();
                  const suggestion =
                    suggestions[activeIndex] ??
                    suggestions.find((item) => normalize(item.name) === term) ??
                    suggestions[0];
                  if (suggestion) choose(suggestion);
                } else if (event.key === 'Escape' && open) {
                  event.stopPropagation();
                  event.preventDefault();
                  setOpen(false);
                } else if (event.key === 'Tab') setOpen(false);
              }}
            />
            {value || query ? (
              <button
                type="button"
                className={styles.clearDestination}
                aria-label="Clear destination"
                onClick={() => {
                  onChange('');
                  setQuery('');
                  inputRef.current?.focus();
                }}
              >
                <X size={16} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={8}
        className={`${styles.popover} ${styles.destinationPopover}`}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (
            event.target instanceof Node &&
            inputRef.current?.parentElement?.parentElement?.contains(event.target)
          )
            event.preventDefault();
        }}
        lang="en"
        dir="ltr"
      >
        <div
          className={styles.suggestionList}
          id={`${id}-list`}
          role="listbox"
          aria-label="Destination suggestions"
        >
          {(['destination', 'hotel'] as const).map((kind) => {
            const group = kind === 'hotel' ? 'Hotels' : 'Destinations';
            if (!suggestions.some((item) => item.kind === kind)) return null;
            return (
              <div key={group} role="group" aria-label={group}>
                <p className={styles.destinationHeading} aria-hidden="true">
                  {group}
                </p>
                {suggestions.map(
                  (item, index) =>
                    item.kind === kind && (
                      <DestinationOption
                        key={item.kind + item.id}
                        id={id + '-option-' + index}
                        active={activeIndex === index}
                        departureDate={departureDate}
                        option={{
                          kind: item.id ? item.kind : 'custom',
                          name: item.name,
                          hint: item.subtitle,
                          location: item.location,
                          image: item.kind === 'hotel' ? item.image : undefined,
                          ...(kind === 'hotel' ? { badge: 'Sample hotel' } : {}),
                        }}
                        onActive={() => setActive(index)}
                        onSelect={() => choose(item)}
                      />
                    ),
                )}
              </div>
            );
          })}
          {!suggestions.length ? (
            <p className={styles.noSuggestions}>
              <Search size={22} aria-hidden="true" />
              No matching destinations or hotels.
            </p>
          ) : null}
        </div>
        <span className="sr-only" aria-live="polite">
          {suggestions.length} suggestions
        </span>
      </PopoverContent>
    </Popover>
  );
}
