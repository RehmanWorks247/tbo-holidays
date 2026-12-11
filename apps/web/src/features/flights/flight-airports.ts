import { parseFlightAirports } from '@hotel/contracts';

export { type FlightAirport,parseFlightAirports } from '@hotel/contracts';

export async function loadAirports({ signal }: { signal: AbortSignal }) {
  const response = await fetch('/data/flight-airports.tsv', { signal });
  if (!response.ok) throw new Error('Airport suggestions are unavailable.');
  return parseFlightAirports(await response.text());
}
