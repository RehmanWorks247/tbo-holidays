'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Minus, Plus, Search, Users } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type FormEvent, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useSitePreferences } from '@/providers/site-preferences-provider';

import { loadAirports } from './flight-airports';
import {
  cabinLabels,
  type FlightSearchFields,
  flightsHref,
  parseFlightSearch,
  passengerFields,
} from './flight-search-params';
import styles from './flights.module.css';

export { type FlightAirport, loadAirports } from './flight-airports';

export function AirportField({
  name,
  initial,
  label,
  onValueChange,
}: {
  name: 'origin' | 'destination';
  initial?: string;
  label?: string;
  onValueChange?: (value: string) => void;
}) {
  const id = useId();
  const [value, setValue] = useState(initial ?? '');
  const [opened, setOpened] = useState(false);
  const directory = useQuery({
    queryKey: ['flight-airports'],
    queryFn: loadAirports,
    enabled: opened,
    staleTime: Infinity,
    retry: false,
  });
  const term = value.trim().toLowerCase();
  const options = term
    ? directory.data?.filter((airport) => airport.search.includes(term)).slice(0, 20)
    : [];
  return (
    <label>
      {label ?? (name === 'origin' ? 'From' : 'To')}
      <Input
        name={name}
        value={value}
        required
        list={id}
        pattern="[a-zA-Z]{3}"
        autoComplete="off"
        placeholder="City or airport code"
        title="Choose a suggestion or enter a three-letter airport code."
        onFocus={() => setOpened(true)}
        onChange={(event) => {
          setValue(event.target.value);
          onValueChange?.(event.target.value);
        }}
      />
      <datalist id={id}>
        {options?.map((item) => (
          <option key={item.code} value={item.code} label={item.label} />
        ))}
      </datalist>
      {directory.isError && <span className={styles.hint}>Enter a three-letter airport code.</span>}
    </label>
  );
}

function TravellersPicker({ initial }: { initial: FlightSearchFields }) {
  const [selection, setSelection] = useState(initial);
  const party = passengerFields.map((field) => {
    const count = Number(selection[field.name]);
    return {
      ...field,
      count:
        Number.isInteger(count) && count >= field.min && count <= field.max ? count : field.min,
    };
  });
  const total = party.reduce((sum, field) => sum + field.count, 0);
  const [adults, , infants] = party;
  const cabin = Object.entries(cabinLabels).find(([value]) => value === selection.cabinClass) ?? [
    'economy',
    cabinLabels.economy,
  ];
  return (
    <div className={styles.party}>
      {party.map(({ name, count }) => (
        <input key={name} name={name} type="hidden" value={count} />
      ))}
      <input type="hidden" name="cabinClass" value={cabin[0]} />
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className={styles.partyTrigger}>
            <span>Travellers and cabin</span>
            <span>
              <Users size={16} aria-hidden="true" />
              {total} {total === 1 ? 'traveller' : 'travellers'} · {cabin[1]}
              <ChevronDown size={15} aria-hidden="true" />
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className={styles.partyPopup} aria-label="Travellers and cabin">
          <h2>Travellers and cabin</h2>
          {party.map(({ name, singular, label, count, min, max }) => (
            <div className={styles.partyRow} role="group" aria-label={label} key={name}>
              <span>{label}</span>
              <div className={styles.stepper}>
                <button
                  type="button"
                  aria-label={'Remove ' + singular}
                  disabled={count <= min || (name === 'adults' && count <= infants!.count)}
                  onClick={() => setSelection({ ...selection, [name]: String(count - 1) })}
                >
                  <Minus size={16} aria-hidden="true" />
                </button>
                <output aria-live="polite">{count}</output>
                <button
                  type="button"
                  aria-label={'Add ' + singular}
                  disabled={
                    count >= max || total >= 9 || (name === 'infants' && count >= adults!.count)
                  }
                  onClick={() => setSelection({ ...selection, [name]: String(count + 1) })}
                >
                  <Plus size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
          <label className={styles.cabin}>
            Cabin
            <select
              aria-label="Cabin"
              value={cabin[0]}
              onChange={(event) => setSelection({ ...selection, cabinClass: event.target.value })}
            >
              {Object.entries(cabinLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <PopoverClose asChild>
            <Button type="button">Done</Button>
          </PopoverClose>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function FlightForm({ initial = {} }: { initial?: FlightSearchFields }) {
  const router = useRouter();
  const { currency } = useSitePreferences();
  const [departure, setDeparture] = useState(initial.departureDate ?? '');
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(
      new FormData(event.currentTarget).entries(),
    ) as FlightSearchFields;
    const result = parseFlightSearch(fields, currency);
    if (!result.success) {
      setError(result.error.issues[0]?.message ?? 'Check your flight search.');
      return;
    }
    setError('');
    router.push(
      flightsHref(
        { ...fields, origin: result.data.origin, destination: result.data.destination },
        true,
      ),
    );
  }
  return (
    <form
      action="/flights"
      method="get"
      onSubmit={submit}
      className={styles.form}
      aria-label="Search flights"
      lang="en"
    >
      <div className={styles.routeFields}>
        <AirportField name="origin" initial={initial.origin} />
        <AirportField name="destination" initial={initial.destination} />
        <label>
          Depart
          <Input
            name="departureDate"
            type="date"
            min={new Date().toISOString().slice(0, 10)}
            required
            value={departure}
            onChange={(event) => setDeparture(event.target.value)}
          />
        </label>
        <label>
          Return (optional)
          <Input
            name="returnDate"
            type="date"
            min={departure || undefined}
            defaultValue={initial.returnDate}
          />
        </label>
        <TravellersPicker initial={initial} />
        <input type="hidden" name="search" value="1" />
        <Button type="submit" variant="action">
          <Search aria-hidden="true" size={16} /> Search flights
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
