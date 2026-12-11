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

export function FlightServices({
  quote,
  locale,
  selections,
  onChange,
  disabled,
}: {
  quote: FlightQuoteResponse;
  locale: SiteLocale;
  selections: FlightServiceSelection[];
  onChange: (value: FlightServiceSelection[]) => void;
  disabled: boolean;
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
  return (
    <details open={groups.size > 0}>
      <summary>Baggage, meals and seats</summary>
      {!quote.services.length && (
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
          {Array.from({ length: adults + children }, (_, passengerIndex) => (
            <fieldset key={passengerIndex} disabled={disabled} className="space-y-2">
              <legend className="font-semibold">
                Passenger {passengerIndex + 1} · {passengerIndex < adults ? 'adult' : 'child'}
              </legend>
              <div className={styles.fields}>
                {[...groups].map(([label, options]) => {
                  const inGroup = (item: FlightServiceSelection) =>
                    item.passengerIndex === passengerIndex &&
                    options.some((option) => option.id === item.optionId);
                  return (
                    <label key={label}>
                      {label}
                      <select
                        value={selections.find(inGroup)?.optionId ?? ''}
                        onChange={(event) => {
                          const remaining = selections.filter((item) => !inGroup(item));
                          if (event.target.value)
                            remaining.push({ passengerIndex, optionId: event.target.value });
                          onChange(remaining);
                        }}
                      >
                        <option value="">No selection</option>
                        {options.map((option) => (
                          <option key={option.id} value={option.id}>
                            {describe(option)}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
      )}
    </details>
  );
}
