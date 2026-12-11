'use client';

import type { HotelSearchSuggestion } from '@hotel/contracts';
import { X } from 'lucide-react';
import { type Ref, useEffect, useEffectEvent, useId, useRef, useState } from 'react';

import { useEnquiryPlaces } from '@/features/hotel-search/queries/use-enquiry-places';
import { useGooglePlaces } from '@/features/hotel-search/queries/use-google-places';
import { useHotelDestinations } from '@/features/hotel-search/queries/use-hotel-destinations';
import { useHotelSuggestions } from '@/features/hotel-search/queries/use-hotel-suggestions';
import {
  buildDestinationOptions,
  type DestinationOptionData,
  type DestinationSelection,
  selectionFor,
  typedSelection,
} from '@/features/hotel-search/utils/destination-options';
import { ApiError } from '@/services/api/api-client';
import { placesApi, type PlaceSuggestions } from '@/services/api/places.api';

import { DestinationOption } from './destination-option';
import styles from './hotel-destination-picker.module.css';

export type { DestinationSelection } from '@/features/hotel-search/utils/destination-options';

export function HotelDestinationPicker({
  id,
  value,
  initialLabel,
  departureDate,
  purpose = 'hotels',
  onChange,
  onResolve,
  onBlur,
  invalid,
  errorId,
  inputRef,
  placeholder,
  allowAnyDestination = false,
}: {
  id: string;
  value: { destination: string; hotelId?: string; hotelName?: string };
  initialLabel?: string;
  departureDate?: string;
  purpose?: 'hotels' | 'package';
  onChange: (selection: DestinationSelection) => void;
  onResolve?: (selection: DestinationSelection) => void;
  onBlur?: () => void;
  invalid?: boolean;
  errorId?: string;
  inputRef?: Ref<HTMLInputElement>;
  placeholder?: string;
  allowAnyDestination?: boolean;
}) {
  const listId = useId();
  const resolveRequest = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [selected, setSelected] = useState<DestinationSelection | null>(null);
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState('');
  const [sessionToken, setSessionToken] = useState('');
  const [resolving, setResolving] = useState(false);
  const [placeError, setPlaceError] = useState(false);
  const directory = useHotelDestinations();
  const selectionId = value.hotelId || value.destination;
  const text = draft?.trim() ?? '';
  const searching = text.length >= 2;
  const suggestions = useHotelSuggestions(draft ?? selectionId, open || !!selectionId);
  const featured = useHotelSuggestions('', open && !text, true);
  const worldEnabled = purpose === 'package' || directory.data?.source === 'live';
  const enquiry = useEnquiryPlaces(text, worldEnabled && open && (!text || searching));
  const allowPlaces =
    purpose === 'package' &&
    directory.data?.source === 'live' &&
    directory.data.googlePlacesEnabled === true;
  const google = useGooglePlaces(text, open && allowPlaces, sessionToken);
  const matches = suggestions.data?.suggestions ?? [];
  const resolved =
    !value.hotelId && value.hotelName
      ? undefined
      : matches.find(
          (hit) =>
            hit.id === selectionId && (value.hotelId ? hit.type === 'hotel' : hit.type !== 'hotel'),
        );
  const restore = useEffectEvent((hit: HotelSearchSuggestion) => onResolve?.(selectionFor(hit)));
  useEffect(() => {
    if (draft === null && resolved) restore(resolved);
  }, [draft, resolved]);
  const displayLabel =
    selected &&
    selected.destination === value.destination &&
    selected.hotelId === value.hotelId &&
    (!value.hotelName || selected.hotelName === value.hotelName)
      ? selected.label
      : resolved
        ? selectionFor(resolved).label
        : initialLabel ||
          (value.hotelName
            ? [value.hotelName, value.destination].filter(Boolean).join(', ')
            : undefined) ||
          (value.hotelId
            ? 'Selected hotel'
            : /^\d+$/.test(selectionId)
              ? 'Selected destination'
              : selectionId);

  useEffect(() => () => resolveRequest.current?.abort(), []);

  function dismiss() {
    resolveRequest.current?.abort();
    setResolving(false);
    setOpen(false);
    setActiveId('');
    setPlaceError(false);
  }
  function select(next: DestinationSelection) {
    dismiss();
    setSelected(next);
    setDraft(null);
    setSessionToken('');
    onChange(next);
  }
  function edit(text: string) {
    resolveRequest.current?.abort();
    setResolving(false);
    setPlaceError(false);
    setSelected(null);
    setDraft(text);
    setOpen(true);
    setActiveId('');
    if (!sessionToken) setSessionToken(crypto.randomUUID());
    onChange(typedSelection(text.trim()));
  }
  async function resolveGoogle(place: PlaceSuggestions['items'][number]) {
    resolveRequest.current?.abort();
    const request = new AbortController();
    resolveRequest.current = request;
    setResolving(true);
    setPlaceError(false);
    try {
      const hit = await placesApi.resolve(
        place.placeId,
        sessionToken,
        request.signal,
        worldEnabled,
      );
      if (!request.signal.aborted)
        select({
          destination: hit.destination,
          cityName: hit.cityName ?? hit.label,
          countryCode: hit.countryCode,
          label:
            (hit.hotelId || hit.hotelName) && hit.cityName
              ? hit.label + ', ' + hit.cityName
              : hit.label,
          ...(hit.hotelId
            ? { hotelId: hit.hotelId, hotelName: hit.label }
            : hit.hotelName
              ? { hotelName: hit.hotelName }
              : {}),
        });
    } catch (error) {
      if (request.signal.aborted) return;
      if (
        purpose === 'package' &&
        error instanceof ApiError &&
        error.code === 'PLACE_NOT_AVAILABLE'
      ) {
        select(typedSelection(place.label.slice(0, 80)));
      } else setPlaceError(true);
    } finally {
      if (!request.signal.aborted) {
        setResolving(false);
        setSessionToken(crypto.randomUUID());
      }
    }
  }

  const options = buildDestinationOptions({
    text,
    directory: directory.data,
    matches,
    featuredHotels: featured.data?.suggestions ?? [],
    searchingCatalogue: suggestions.loading,
    catalogueFailed: !!suggestions.error,
    mockCatalogue: (searching ? suggestions : featured).data?.source === 'mock',
    enquiry: enquiry.data,
    places: allowPlaces ? google.data?.items : undefined,
    allowEnquiry: purpose === 'package',
    allowCustom: purpose === 'package',
    loadingEnquiry: enquiry.loading,
    loadingGoogle: google.loading,
  });
  if (allowAnyDestination && (!text || 'any destination'.startsWith(text.toLowerCase()))) {
    options.unshift({
      id: 'any-destination',
      name: 'Any destination',
      kind: 'country',
      group: 'Destinations',
      hint: '',
      selection: typedSelection(''),
    });
  }
  function pick(option: DestinationOptionData) {
    if (option.place) void resolveGoogle(option.place);
    else select(option.selection);
  }
  const groups = [...new Set(options.map((option) => option.group))];
  const active = options.findIndex((option) => option.id === activeId);
  function move(direction: number) {
    setOpen(true);
    if (!options.length) return;
    const index =
      active < 0
        ? direction > 0
          ? 0
          : options.length - 1
        : (active + direction + options.length) % options.length;
    setActiveId(options[index]!.id);
    document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: 'nearest' });
  }

  return (
    <div
      className={styles.picker}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          const exact = searching
            ? options.filter(
                (item) =>
                  item.selection &&
                  item.kind !== 'custom' &&
                  item.name.toLowerCase() === text.toLowerCase(),
              )
            : [];
          if (exact.length === 1 && exact[0]?.selection) select(exact[0].selection);
          else dismiss();
          onBlur?.();
        }
      }}
    >
      <input
        ref={inputRef}
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-expanded={open}
        aria-activedescendant={open && active !== -1 ? `${listId}-${active}` : undefined}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        autoComplete="off"
        placeholder={placeholder ?? 'Country, city or hotel name'}
        maxLength={80}
        value={draft ?? displayLabel}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(event) => edit(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' && open) {
            event.preventDefault();
            event.stopPropagation();
            dismiss();
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            move(event.key === 'ArrowDown' ? 1 : -1);
          } else if (event.key === 'Enter' && open) {
            const exact = options.filter((item) => item.name.toLowerCase() === text.toLowerCase());
            const option = options[active] ?? (exact.length === 1 ? exact[0] : undefined);
            if (!option && exact.length > 1) {
              event.preventDefault();
              move(1);
              return;
            }
            if (option) {
              event.preventDefault();
              pick(option);
            } else dismiss();
          }
        }}
      />
      {(draft ?? displayLabel) && (
        <button
          className={styles.clear}
          type="button"
          aria-label="Clear destination"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            document.getElementById(id)?.focus();
            edit('');
          }}
        >
          <X size={15} aria-hidden="true" />
        </button>
      )}
      {open && (
        <div className={styles.dropdown} lang="en">
          <div
            id={listId}
            role="listbox"
            aria-label="Destination suggestions"
            aria-busy={suggestions.loading || google.loading || enquiry.loading || resolving}
          >
            {groups.map((group) => (
              <div key={group} role="group" aria-label={group}>
                <div aria-hidden="true" className={styles.groupHeading}>
                  {group}
                </div>
                {options.map((option, i) => {
                  if (option.group !== group) return null;
                  return (
                    <DestinationOption
                      key={option.id}
                      option={option}
                      id={listId + '-' + i}
                      active={active === i}
                      departureDate={departureDate}
                      onActive={() => setActiveId(option.id)}
                      onSelect={() => pick(option)}
                    />
                  );
                })}
              </div>
            ))}
          </div>
          {options.some((option) => option.attribution === 'GeoNames' || option.monthlyHighC) && (
            <p className={styles.attribution}>
              Location data from{' '}
              <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
                GeoNames
              </a>
            </p>
          )}
          {allowPlaces && google.data?.items.length ? (
            <p className={styles.attribution} translate="no" aria-label="Google Maps attribution">
              Google Maps
            </p>
          ) : null}
          {resolving && <p role="status">Matching this location…</p>}
          {placeError && (
            <p role="alert">This location could not be matched. Choose another suggestion.</p>
          )}
          {enquiry.error && purpose === 'package' && (
            <p role="status">
              Worldwide suggestions are temporarily unavailable. You can enter a destination for
              your search.
            </p>
          )}
          {allowPlaces && google.failed && (
            <p role="status">Wider location search is temporarily unavailable.</p>
          )}
          {searching && suggestions.error && (
            <p role="status">
              Hotel suggestions are unavailable.{' '}
              <button type="button" onClick={() => void suggestions.refetch()}>
                Try again
              </button>
            </p>
          )}
          {(searching
            ? suggestions.loading || google.loading || enquiry.loading
            : directory.isPending) && <p role="status">Finding destinations…</p>}
          {!options.length &&
            !google.loading &&
            !enquiry.loading &&
            !suggestions.loading &&
            !directory.isPending &&
            !suggestions.error && (
              <p role="status">
                {text
                  ? 'No matches. Try another country, city or hotel name.'
                  : 'Enter a country, city or hotel name to search.'}
              </p>
            )}
          {!!options.length && (
            <span className="sr-only" role="status">
              {options.length} suggestions available. Use the up and down arrows to choose.
            </span>
          )}
        </div>
      )}
    </div>
  );
}
