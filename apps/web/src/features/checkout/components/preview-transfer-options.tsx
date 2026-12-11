'use client';

import { Accessibility, BusFront, CarFront, Check, Zap } from 'lucide-react';

import { previewMoney } from '@/features/hotel-search/data/preview-hotels';

import styles from './preview-checkout.module.css';

export const previewTransfers = [
  {
    id: 'shuttle',
    name: 'Shuttle',
    priceMinor: 2600,
    icon: BusFront,
    features: ['Shared coach or minibus', 'Pick-up within an hour of landing'],
  },
  {
    id: 'express',
    name: 'Express shuttle',
    priceMinor: 3500,
    icon: Zap,
    features: ['Shared coach or minibus', 'Set pick-up time and fewer stops'],
  },
  {
    id: 'private',
    name: 'Standard Private',
    priceMinor: 13500,
    icon: CarFront,
    features: ['Standard car for your group only', 'No extra stops or wait for pick-up'],
  },
  {
    id: 'accessible',
    name: 'Wheelchair accessible',
    priceMinor: 19300,
    icon: Accessibility,
    features: [
      'Wheelchair accessible minibus',
      'Tail lift or ramp for easy boarding',
      'No extra stops',
    ],
  },
] as const;

export type PreviewTransferId = (typeof previewTransfers)[number]['id'];

const holyCityTransfers = {
  makkah: {
    airport: 'Jeddah (JED)',
    city: 'Makkah',
    rates: { shuttle: 6800, express: 8900, private: 17500, accessible: 22500 },
  },
  madinah: {
    airport: 'Madinah (MED)',
    city: 'Madinah',
    rates: { shuttle: 3200, express: 4400, private: 8500, accessible: 12800 },
  },
} as const;

export function transfersForPreviewStay(destination: string) {
  const route =
    destination === 'makkah' || destination === 'madinah'
      ? holyCityTransfers[destination]
      : undefined;
  const options = previewTransfers.map((option) => ({
    ...option,
    priceMinor: route?.rates[option.id] ?? option.priceMinor,
  }));
  return { route, options };
}

export function PreviewTransferOptions({
  selected,
  route,
  options,
  pickup,
  onSelect,
  onPickupChange,
}: {
  selected: PreviewTransferId | null;
  route: ReturnType<typeof transfersForPreviewStay>['route'];
  options: ReturnType<typeof transfersForPreviewStay>['options'];
  pickup: string;
  onSelect: (value: PreviewTransferId | null) => void;
  onPickupChange: (value: string) => void;
}) {
  return (
    <section aria-labelledby="transfer-heading">
      <h1 id="transfer-heading" className={styles.heading}>
        Add transfer
      </h1>
      <p className={styles.introduction}>
        {route
          ? `Choose a sample return transfer for your group between ${route.airport} airport and your hotel in ${route.city}.`
          : 'Choose a sample return transfer for your group between the pick-up point and hotel.'}
      </p>
      <label className={styles.pickupLabel} htmlFor="preview-pickup">
        Select pick-up point
      </label>
      <select
        id="preview-pickup"
        className={styles.select}
        value={pickup}
        onChange={(event) => onPickupChange(event.target.value)}
      >
        <option value="airport">
          {route ? route.airport + ' airport' : 'Destination airport'}
        </option>
        {!route && <option value="station">Central train station</option>}
        {!route && <option value="port">Cruise port</option>}
      </select>
      <fieldset className={styles.transferGroup}>
        <legend className={styles.srOnly}>Choose a return transfer</legend>
        <label className={styles.noTransfer}>
          <span>Continue without transfer</span>
          <input
            type="radio"
            name="preview-transfer"
            checked={selected === null}
            onChange={() => onSelect(null)}
          />
        </label>
        {options.map((transfer) => {
          const Icon = transfer.icon;
          return (
            <label
              key={transfer.id}
              className={`${styles.transferCard} ${selected === transfer.id ? styles.transferSelected : ''}`}
            >
              <div className={styles.transferName}>
                {transfer.id === 'private' ? <span className={styles.fastest}>Fastest</span> : null}
                <Icon size={29} strokeWidth={1.45} aria-hidden="true" />
                <strong>{transfer.name}</strong>
              </div>
              <ul className={styles.transferFeatures}>
                {transfer.features.map((feature) => (
                  <li key={feature}>
                    <Check size={13} aria-hidden="true" />
                    {feature}
                  </li>
                ))}
              </ul>
              <div className={styles.transferChoice}>
                <strong>{previewMoney(transfer.priceMinor)}</strong>
                <input
                  type="radio"
                  name="preview-transfer"
                  value={transfer.id}
                  checked={selected === transfer.id}
                  onChange={() => onSelect(transfer.id)}
                  aria-label={`${transfer.name}, ${previewMoney(transfer.priceMinor)} return`}
                />
              </div>
            </label>
          );
        })}
      </fieldset>
      <p className={styles.smallPrint}>Return journey · Illustrative transfer options and prices</p>
    </section>
  );
}
