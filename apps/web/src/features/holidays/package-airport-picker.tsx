'use client';

import { departureAirports, type HolidayPlan } from '@hotel/contracts';
import { Check, PlaneTakeoff } from 'lucide-react';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';

import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import styles from '@/features/hotel-search/components/preview-search-form.module.css';

import {
  type Airport,
  type AirportCode,
  airportMembers,
  type AirportMode,
  type AirportOption,
  departureChoices,
  filterDepartureGroups,
  reconcileAirports,
  type SelectedAirport,
} from './departure-airports';

export function PackageAirportPicker({
  airport,
  additionalAirports,
  destination = '',
  countryCode,
  mode = 'enquiry',
  includeEnquiry = false,
  onIncludeEnquiry,
  onDealClose,
  onChange,
}: {
  airport: Airport;
  destination?: string;
  countryCode?: string;
  mode?: AirportMode;
  includeEnquiry?: boolean;
  onIncludeEnquiry?: () => void;
  onDealClose?: () => void;
  additionalAirports?: HolidayPlan['additionalAirports'];
  onChange: (airport: Airport, additionalAirports: HolidayPlan['additionalAirports']) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setIsOpen] = useState(false);
  function setOpen(next: boolean) {
    setIsOpen(next);
    if (!next && open) onDealClose?.();
  }
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [notice, setNotice] = useState<{ city: string; removed: string; message: string }>();
  const { groups, eligible, city, sample, canRequestOthers } = departureChoices(
    destination,
    mode,
    includeEnquiry,
    countryCode,
  );
  const reconciled = reconcileAirports(airport, additionalAirports, eligible);
  const removed = reconciled.removed.join(',');
  if (removed && (notice?.removed !== removed || notice.city !== city)) {
    const names = reconciled.removed.map((code) => departureAirports[code]).join(', ');
    setNotice({
      city,
      removed,
      message: names + ' removed from your departures' + (city ? ' for ' + city : '') + '.',
    });
  }
  const applyReconciliation = useEffectEvent(() => {
    if (reconciled.removed.length) onChange(reconciled.airport, reconciled.additionalAirports);
  });
  useEffect(() => {
    if (removed) applyReconciliation();
  }, [removed, city]);
  const chosen = [reconciled.airport, ...(reconciled.additionalAirports ?? [])];
  const selectedCodes = new Set(
    chosen.flatMap(airportMembers).filter((code) => eligible.includes(code)),
  );
  const filteredGroups = filterDepartureGroups(groups, query);
  const found = filteredGroups.flatMap((group) => group.options);
  const selectedRegion = groups
    .flatMap((group) => group.options)
    .find(
      (region) =>
        region.regional &&
        region.id !== 'ANY' &&
        selectedCodes.size === region.members.length &&
        region.members.every((code) => selectedCodes.has(code)),
    );
  const searchMode = mode === 'search';
  function displayName(id: string, name: string) {
    if (onDealClose && id === 'ANY') return 'Any airport';
    if (searchMode && id === 'ANY') return 'Any departure airport';
    if (searchMode && id === 'LON') return 'Any London Airport';
    return name;
  }
  const singleName = displayName(reconciled.airport, departureAirports[reconciled.airport]);
  const summary = selectedRegion
    ? displayName(selectedRegion.id, selectedRegion.name)
    : (searchMode && reconciled.airport !== 'ANY' && !reconciled.additionalAirports?.length
        ? singleName + ' (' + reconciled.airport + ')'
        : singleName) +
      (reconciled.additionalAirports?.length ? ' + ' + reconciled.additionalAirports.length : '');
  function isSelected(option: AirportOption) {
    return option.id === 'ANY'
      ? airport === 'ANY'
      : option.members.every((code) => selectedCodes.has(code));
  }
  function toggle(option: AirportOption) {
    setNotice(undefined);
    if (option.id === 'ANY') {
      onChange('ANY', undefined);
    } else {
      const remove = isSelected(option);
      const next: SelectedAirport[] = [];
      for (const item of chosen) {
        if (item === 'ANY') continue;
        const airports = airportMembers(item).filter((code) => eligible.includes(code));
        const other = airports.filter((code) => !option.members.includes(code));
        // Keep untouched legacy regions compact. A partial region becomes explicit airports.
        if (other.length === airports.length) next.push(item);
        else next.push(...other);
      }
      if (!remove) next.push(...(option.legacy ? [option.legacy] : option.members));
      // Older links may contain both a region and one of its airports.
      // Each retained choice adds at least one airport from the bounded directory.
      const seen = new Set<AirportCode>();
      const [first, ...rest] = next.flatMap((item): SelectedAirport[] => {
        const codes = airportMembers(item).filter((code) => eligible.includes(code));
        const uncovered = codes.filter((code) => !seen.has(code));
        uncovered.forEach((code) => seen.add(code));
        return uncovered.length === codes.length ? [item] : uncovered;
      });
      onChange(first ?? 'ANY', rest.length ? rest : undefined);
    }
    setQuery('');
    setActive(-1);
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className={styles.airportField} data-field="airport">
          <label htmlFor={id}>Departure airport</label>
          <div className={styles.inputRow}>
            <PlaneTakeoff size={18} aria-hidden="true" />
            <input
              id={id}
              ref={input}
              role="combobox"
              aria-controls={open ? id + '-list' : undefined}
              aria-expanded={open}
              aria-activedescendant={
                open && found[active] ? id + '-' + found[active]!.id : undefined
              }
              aria-autocomplete="list"
              autoComplete="off"
              placeholder={open ? 'Search airport or code' : 'Any departure airport'}
              value={open ? query : summary}
              onFocus={() => {
                setOpen(true);
                setQuery('');
                setActive(-1);
              }}
              onClick={() => setOpen(true)}
              onChange={(e) => {
                setOpen(true);
                setQuery(e.target.value);
                setActive(-1);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && found.length) {
                  e.preventDefault();
                  setOpen(true);
                  const next =
                    e.key === 'ArrowDown'
                      ? (active + 1) % found.length
                      : (active <= 0 ? found.length : active) - 1;
                  setActive(next);
                  document
                    .getElementById(id + '-' + found[next]!.id)
                    ?.scrollIntoView({ block: 'nearest' });
                } else if (e.key === 'Enter' && open) {
                  e.preventDefault();
                  const row = found[active >= 0 ? active : 0];
                  if (row) toggle(row);
                } else if (e.key === 'Escape' || e.key === 'Tab') {
                  if (e.key === 'Escape' && open) {
                    e.preventDefault();
                    e.stopPropagation();
                  }
                  setOpen(false);
                  setQuery('');
                  setActive(-1);
                }
              }}
            />
          </div>
          {notice && notice.city === city && (
            <p role="status" className="text-xs text-muted-foreground">
              {notice.message}
            </p>
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className={styles.popover + ' ' + styles.airportPopover}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (e.target === input.current) e.preventDefault();
        }}
      >
        {!searchMode && (
          <p className="px-3 py-2 text-xs text-muted-foreground">
            {sample ? 'Sample flight routes. ' : 'Enquiry preferences. '}
            {(!sample || includeEnquiry) &&
              'Our team confirms connections, schedules and availability for your dates.'}
          </p>
        )}
        <div
          className={styles.suggestionList}
          role="listbox"
          id={id + '-list'}
          aria-label="Departure airports and regions"
          aria-multiselectable="true"
        >
          {filteredGroups.map((group) => (
            <div role="group" aria-label={group.name} key={group.name}>
              <p className={styles.airportGroup} aria-hidden="true">
                {group.name}
              </p>
              {group.options.map((option) => (
                <button
                  key={option.id}
                  id={id + '-' + option.id}
                  type="button"
                  role="option"
                  data-active={found[active]?.id === option.id || undefined}
                  aria-selected={isSelected(option)}
                  tabIndex={-1}
                  className={styles.airportOption}
                  onPointerMove={() => setActive(found.indexOf(option))}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => toggle(option)}
                >
                  <span>
                    {displayName(option.id, option.name)}
                    {option.regional && !!option.members.length && (
                      <small className="block">{option.members.join(' · ')}</small>
                    )}
                  </span>
                  {!option.regional && <small>{option.id}</small>}
                  {isSelected(option) && <Check size={15} aria-hidden="true" />}
                </button>
              ))}
            </div>
          ))}
        </div>
        {canRequestOthers && !includeEnquiry && onIncludeEnquiry && (
          <button
            type="button"
            className="block px-3 py-2 text-sm underline"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              onIncludeEnquiry();
              setActive(-1);
            }}
          >
            Choose another UK airport for an enquiry
          </button>
        )}
        {!found.length && <p className={styles.noSuggestions}>No matching airports.</p>}
        <div className={searchMode ? styles.airportActions : undefined}>
          {searchMode && (
            <button
              type="button"
              disabled={airport === 'ANY'}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange('ANY', undefined);
                setQuery('');
                setActive(-1);
              }}
            >
              Clear
            </button>
          )}
          <button
            type="button"
            className={styles.doneButton}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setOpen(false)}
          >
            Done
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
