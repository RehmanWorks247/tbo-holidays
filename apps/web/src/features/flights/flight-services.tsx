import {
  type FlightQuoteResponse,
  type FlightServiceOption,
  type FlightServiceSelection,
  formatMinorAmount,
} from '@hotel/contracts';

import type { SiteLocale } from '@/lib/site-preferences';

import styles from './flights.module.css';

export function quotedSelections(services: FlightServiceOption[]): FlightServiceSelection[] {
  return services.flatMap(({ id, selectedPassengers }) =>
    id
      ? (selectedPassengers ?? []).map((passengerIndex) => ({ passengerIndex, optionId: id }))
      : [],
  );
}

export function sameSelections(first: FlightServiceSelection[], second: FlightServiceSelection[]) {
  return (
    first.length === second.length &&
    first.every((a) =>
      second.some((b) => b.passengerIndex === a.passengerIndex && b.optionId === a.optionId),
    )
  );
}

export function requestsGroupBaggage(returnTo: string) {
  if (!/^\/holidays\/\d{1,16}\?/.test(returnTo)) return false;
  const values = new URL(returnTo, 'https://holiday.invalid').searchParams.getAll('dealBags');
  return values.length === 1 && values[0] === 'all';
}

export function selectForPassengers(
  selections: FlightServiceSelection[],
  options: FlightServiceOption[],
  passengers: number[],
  optionId: string,
) {
  if (optionId && !options.some((option) => option.id === optionId)) return selections;
  const remaining = selections.filter(
    (item) =>
      !passengers.includes(item.passengerIndex) ||
      !options.some((option) => option.id === item.optionId),
  );
  if (optionId) {
    for (const passengerIndex of passengers) remaining.push({ passengerIndex, optionId });
  }
  return remaining;
}

export function FlightServices({
  quote,
  locale,
  selections,
  onChange,
  disabled,
  groupBaggage = false,
}: {
  quote: FlightQuoteResponse;
  locale: SiteLocale;
  selections: FlightServiceSelection[];
  onChange: (value: FlightServiceSelection[]) => void;
  disabled: boolean;
  groupBaggage?: boolean;
}) {
  const categories = { baggage: 'Baggage', meal: 'Meal', seat: 'Seat' };
  const groups = new Map<string, FlightServiceOption[]>();
  const displayOnly: FlightServiceOption[] = [];
  function describe(option: FlightServiceOption) {
    return (
      option.description +
      (option.amount !== undefined && option.currency
        ? ' · ' + formatMinorAmount(option.amount, option.currency, locale)
        : '')
    );
  }
  for (const service of quote.services) {
    if (!service.id) {
      displayOnly.push(service);
      continue;
    }
    const label = [
      categories[service.category],
      [service.origin, service.destination].filter(Boolean).join(' → '),
    ]
      .filter(Boolean)
      .join(' · ');
    const options = groups.get(label) ?? [];
    options.push(service);
    groups.set(label, options);
  }
  const { adults, children } = quote.criteria;
  const seated = Array.from({ length: adults + children }, (_, index) => index);
  const baggage = [...groups].filter(([, options]) => options[0]?.category === 'baggage');

  function servicePicker(label: string, options: FlightServiceOption[], passengerIndex?: number) {
    const all = passengerIndex === undefined;
    const passengers = all ? seated : [passengerIndex];
    const selected = passengers.map(
      (index) =>
        selections.find(
          (item) =>
            item.passengerIndex === index && options.some((option) => option.id === item.optionId),
        )?.optionId ?? '',
    );
    const mixed = selected.some((value) => value !== selected[0]);
    return (
      <label key={label}>
        {label}
        {all && ' for everyone'}
        <select
          value={mixed ? 'mixed' : selected[0]}
          onChange={(event) =>
            onChange(selectForPassengers(selections, options, passengers, event.target.value))
          }
        >
          {mixed && (
            <option value="mixed" disabled>
              Varies by passenger
            </option>
          )}
          <option value="">No selection</option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {describe(option)}
            </option>
          ))}
        </select>
      </label>
    );
  }

  return (
    <details open={groupBaggage || groups.size > 0}>
      <summary>Baggage, meals and seats</summary>
      {groupBaggage &&
        (baggage.length ? (
          <fieldset disabled={disabled} className="my-3 min-w-0 space-y-2 rounded-lg border p-3">
            <legend className="font-semibold">Checked bags for all adults and children</legend>
            <p>
              Choose the same allowance for each seated passenger. You can change individual choices
              below before rechecking the price.
            </p>
            <div className={styles.fields}>
              {baggage.map(([label, options]) => servicePicker(label, options))}
            </div>
          </fieldset>
        ) : (
          <p>
            The airline offers no selectable checked bags for this fare. Check the fare conditions
            for included baggage.
          </p>
        ))}
      {!groupBaggage && !quote.services.length && (
        <p>The airline supplied no additional service options for this fare.</p>
      )}
      {displayOnly.length > 0 && (
        <ul>
          {displayOnly.map((service, i) => (
            <li key={i}>
              {describe(service)}{' '}
              {service.origin &&
                service.destination &&
                '(' + service.origin + ' → ' + service.destination + ')'}
            </li>
          ))}
        </ul>
      )}
      {groups.size > 0 && (
        <div className={styles.section}>
          <p>
            Choose services for each passenger, then update the fare to check the total. Some
            airlines require a baggage choice for every flight.
          </p>
          {seated.map((passengerIndex) => (
            <fieldset key={passengerIndex} disabled={disabled} className="space-y-2">
              <legend className="font-semibold">
                Passenger {passengerIndex + 1} · {passengerIndex < adults ? 'adult' : 'child'}
              </legend>
              <div className={styles.fields}>
                {[...groups].map(([label, options]) =>
                  servicePicker(label, options, passengerIndex),
                )}
              </div>
            </fieldset>
          ))}
        </div>
      )}
    </details>
  );
}
