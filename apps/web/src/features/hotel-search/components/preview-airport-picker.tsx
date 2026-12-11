'use client';

import type { HolidayPlan } from '@hotel/contracts';

import { departureChoices, reconcileAirports } from '@/features/holidays/departure-airports';
import { PackageAirportPicker } from '@/features/holidays/package-airport-picker';

import { canonicalSampleAirport, sampleAirport } from '../data/preview-flights';
import { changePreviewDestination, type PreviewStay } from '../data/preview-hotels';

type Airport = HolidayPlan['airport'];
function requireSampleAirport(code: Airport) {
  const option = sampleAirport(code);
  if (!option) throw new RangeError('Unsupported sample departure');
  return option;
}

function toCanonicalAdditional(codes?: PreviewStay['additionalAirports']) {
  return codes?.map((code) => canonicalSampleAirport[code]);
}
function toSampleSelection(code: Airport, others?: HolidayPlan['additionalAirports']) {
  return {
    departureAirport: requireSampleAirport(code),
    additionalAirports: others?.map(requireSampleAirport).filter((option) => option !== 'any'),
  };
}

export function stayForSampleDestination(stay: PreviewStay, destination: string): PreviewStay {
  const next = changePreviewDestination(stay, destination);
  if (stay.product !== 'hotel-flights') return next;
  const { eligible } = departureChoices(destination, 'preview');
  const origin = reconcileAirports(
    canonicalSampleAirport[stay.departureAirport],
    toCanonicalAdditional(stay.additionalAirports),
    eligible,
  );
  return { ...next, ...toSampleSelection(origin.airport, origin.additionalAirports) };
}

export function PreviewAirportPicker({
  stay,
  onChange,
}: {
  stay: PreviewStay;
  onChange: (value: Pick<PreviewStay, 'departureAirport' | 'additionalAirports'>) => void;
}) {
  return (
    <PackageAirportPicker
      mode="preview"
      destination={stay.destination}
      airport={canonicalSampleAirport[stay.departureAirport]}
      additionalAirports={toCanonicalAdditional(stay.additionalAirports)}
      onChange={(code, others) => onChange(toSampleSelection(code, others))}
    />
  );
}
