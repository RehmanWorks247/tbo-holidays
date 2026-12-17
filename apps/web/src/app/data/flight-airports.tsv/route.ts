import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Materialized as a static response by Next at build time.
export const dynamic = 'force-static';

export async function GET() {
  const directory = await readFile(
    resolve('node_modules/@hotel/contracts/data/flight-airports.tsv'),
  );
  return new Response(directory.toString('utf8'), {
    headers: { 'Content-Type': 'text/tab-separated-values; charset=utf-8' },
  });
}
