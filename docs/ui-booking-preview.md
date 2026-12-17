# Hotel booking UI preview

Open `/preview/hotels` for the standalone sample hotel journey or
`/preview/hotels?product=hotel-flights` for the flight-and-hotel fixture journey.
Run the web app with `pnpm --filter @hotel/web dev`. The preview runs without
the API, PostgreSQL, Redis, supplier credentials or a signed-in user.

The preview includes searchable destination and hotel suggestions, per-room
adult/child controls, stay dates, local result filters, a hotel room-selection
screen, and an extras → passengers → payment walkthrough. Unknown hotel or room
IDs return the normal not-found page. The live hotel and protected checkout
routes keep their existing behavior and authorization.

Result cards include a working photo gallery. The preview filters by hotel
name, budget, board basis, stars, guest score, facilities and refundable rooms. The price display can show the whole party or the average per traveller.
Hotel-plus-flight results let travellers compare sample departure options
and filter outbound and return legs by local departure time. Both time windows
apply to the same flight option. These selections travel in the URL through
room choice and checkout. Itineraries use the airports’ local time zones and
display overnight arrivals. Hotel nights start on the local arrival date.
On the public `/holidays` results page in mock mode, flexible and multi-airport searches
also have controls to compare the requested dates and airports. An undated
search uses a labelled example departure. Travellers can open a real enquiry
itinerary with their chosen criteria from the results.

## Component boundaries

- `features/hotel-search/data/preview-hotels.ts` owns typed presentation fixtures,
  bounded URL parsing and demo navigation. It does not import supplier data or
  database records. Selection IDs are never sent to booking endpoints.
- Search controls and results live in `features/hotel-search/components/preview-*`.
- Hotel summary, gallery and room options live in
  `features/hotel-details/components/preview-*`.
- Extras, passengers, payment display and summary live in
  `features/checkout/components/preview-*`.
- `app/(public)/preview` composes these features. `components/shared/preview-shell`
  owns the shared preview notice and navigation.

Only stay and hotel/room selections appear in URLs. Passenger fields remain in
component memory and are discarded on refresh/navigation; they are never logged,
sent to a server or saved to browser storage. Each room has fields for all its passengers. The payment step shows the submitted
lead contact, two unavailable deposit plans, Pay in full and a disabled PayPal
button. The sample Stripe checkout action is disabled. The preview never reports a
successful payment or confirmed booking.

## Data and performance

All amounts are integer GBP minor units representing illustrative display prices.
Each room has a seven-night sample rate. The preview scales it by nights and
rooms, rounding once to the nearest penny. Package totals also include a sample
return fare per traveller, including children, based on destination, outbound
weekday and flight option. Optional checkout transfers add one group charge.
These amounts never enter quoting, payments or booking services.
The preview is explicitly English/GBP regardless of global language or currency
preferences. Reviews, temperatures, location illustrations and hotel photography
are samples; photos use the existing locally stored assets.

The implementation reuses installed React/Next.js and Radix primitives, CSS
Modules and local optimized images. **Show on map** loads Leaflet and
OpenStreetMap tiles on demand. All filtered fixtures use illustrative
coordinates and the same room and price as the list. Selecting a marker
opens a preview with a link to the matching sample deal. Separate routes
keep checkout out of the search page's initial module graph. Images use bounded
responsive sizes and are lazy loaded except for the main visible hotel image.

When connecting real data, keep the presentational components and replace fixture
inputs with validated public API response models. Route live room selection
through authenticated rate recheck, owned quotes, guest validation and the
existing idempotent booking/payment services. Backend prices and statuses remain
authoritative. The public demo route is not a shortcut around that workflow.

Preview pages are marked `noindex, nofollow` and are not a sales flow.
