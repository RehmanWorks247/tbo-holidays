# Real hotel catalogue and suggestions

The backend reads TBO's authenticated `CountryList`, `CityList`,
`TBOHotelCodeList` and `HotelDetails` endpoints. No fictional fallback enters the
live hotel flow. The explicit preview remains separate.

Current recurring imports use the [durable 15-day catalogue worker](catalogue-sync.md).
The historical verification notes below do not establish current supplier certification.

## Activate and verify the staging account

On 26 November 2026 the agency’s staging account passed the read verifier in
Dubai and Makkah/Mecca. TBO supplied USD room rates and accepted the read-only
PreBook checks. The Dubai sample included property supplements in AED and CNY.
The app preserves the supplier’s currency on each charge. The staging
storefront and the remaining live sales requirements are listed in the
[launch handover](launch-handover.md#provide-these-inputs-when-ready).

On 28 November 2026 the same staging account returned GBP for Mercure Aberdeen
Caledonian Hotel and Glockenhof Zürich. In Aberdeen, the 26–28 December stay
previously verified in USD also returned GBP on the new check. Search and
same-room PreBook agreed. Zürich retained its separately denominated CHF charge.

Set `NEXT_PUBLIC_HOTEL_RATE_CURRENCY=GBP` to use the last verified account
currency when building the staging storefront. If TBO changes its profile,
the search can offer to repeat the same stay in the currency TBO returned.
The traveller's choice applies to subsequent hotel searches in that browser
tab. Retrying clears numeric price limits and preserves other filters, the
selected property, dates and guests. Each property charge keeps its own currency.

The Zurich staging search and price recheck returned a USD room with a CHF 14
charge payable at Glockenhof Zürich. The application uses each currency’s
published minor unit for supplier charges and preserves the separate six-currency
checkout list. Numeric minor units are sourced from the SIX ISO 4217 List One
release of 17 September 2026. [SIX currency standards](https://www.six-group.com/en/products-services/financial-information/market-reference-data/data-standards.html)

The assigned URL and credentials belong only in the ignored root `.env`.
`TBO_READS_ENABLED` remains false until account verification succeeds. From a
machine that can reach PostgreSQL, Redis and the assigned HTTPS supplier endpoint:

```sh
pnpm db:generate
pnpm db:deploy
pnpm --filter @hotel/api tbo:verify
```

The verification command makes only country/city/catalogue/detail/availability/
PreBook reads. It validates runtime schemas and identities and prints sanitized
counts, returned currencies and status; it never stores credentials or rate tokens
in fixtures. `TBO_VERIFY_COUNTRY` and `TBO_VERIFY_CITY` can override the sample
AE/Dubai. It does not change `.env`. Confirm the observed profile currency and
pricing interpretation before enabling `TBO_READS_ENABLED=true`, then synchronize
the catalogue using the commands below and start the app with `pnpm dev`.

On Windows, the launcher can verify and enable reads for one application launch:

```powershell
.\Start-HotelApp.ps1 -EnableTboReads
```

Stop the existing API and frontend, then run this in a normal,
non-Administrator PowerShell. Next.js permits one development process per checkout,
even when ports differ. Verification must pass before catalogue synchronization
and startup with reads enabled. This flag leaves `.env` unchanged and does not
enable bookings or payments. Open [the hotel catalogue](http://localhost:3001/hotels)
after the launcher reports readiness. Use `-VerifyIntegrations` additionally to
apply dedicated test migrations and run integration tests.

On 28 October 2026 this workspace's supplier verification was blocked by DNS
(`ENOTFOUND`), and local database connections were denied by the execution
environment. No real inventory, account currency or end-to-end latency was
verified. Booking and payment integrations retain their existing disabled state.
The 29 October 2026 retry again failed at CountryList with
`SUPPLIER_UNAVAILABLE`; a direct DNS lookup confirmed `ENOTFOUND` for
`api.tbotechnology.in`. The current ignored `.env` retains
`TBO_READS_ENABLED=false`. No real account payload or end-to-end search was
verified from this runner.

The 29 October search changes passed lint, all application TypeScript checks and
the backend build using the existing generated Prisma client. The frontend suite
passed 245 tests; the focused catalogue, supplier and search suite passed 109.
The full backend suite's 30 HTTP boundary tests could not connect to their local
test servers (`EACCES`); dedicated test migrations could not reach PostgreSQL
(`P1001`). The standard build could not replace the engine DLL held by the running
API, and the separate webpack build was denied a write under `.next` (`EPERM`).
These environment failures are not successful integration or build verification.
The launcher reuses a generated Prisma client only after its full schema and
package version match, avoiding unnecessary engine replacement during a restart.

## Hotel results map

The results map loads Leaflet when opened. It uses coordinates already supplied
by the hotel API. No geocoding or Google Maps key is required. If the whole
result fits on the current page, the browser reuses those hotels directly.
Otherwise it requests a compact response across all pages. The number of
hotels with coordinates is reported separately from the total.

`/holidays/maps?nights=7&rooms=2&date=2027-12-04&flexibility=0&sort=POPULAR`
opens the map with the same parameters as the holiday results list. Large
worldwide holiday searches open around the Mediterranean. The map count,
available filter counts and hotel picker follow the visible area. Moving
the map does not narrow the list when the traveller closes it. Selecting
a filter or changing the price basis updates both views.

The browser groups close pins in screen space and limits the view to 25
anchors. At low zoom it increases the spacing. For priced results the
lowest eligible price in a group normally appears first. The selected
hotel takes priority while its preview is open. Zooming in reveals more
individual properties. The hotel count includes grouped properties.

For destination searches with at least 100 mapped results, the opening view
can focus on the main area when at least 99% of hotels sit within one degree
of their average coordinates and an outlier lies over four degrees away.
**Fit all hotels** always includes every mapped result. Switching between
total and per-person prices keeps the same selection if the hotel still
matches the filters. The catalogue supports name and star filters. Priced
searches also show the available rate and hotel filters.

- `GET /hotels/search/map` uses the same stay, filters, eligible rooms, sort
  order and short-lived inventory as `GET /hotels/search`. Pins display
  backend stay prices or the supplied per-traveller averages. The response
  omits rate references and room details.
- `GET /hotels/catalog/map` uses stored catalogue data without prices. Searches
  above 2,000 matches return geographic groups and isolated hotels. Zooming
  or panning requests the exact visible area with `south`, `north`, `west`
  and `east` after movement settles. Aggregates include star counts and a
  representative hotel ID for each grid cell. An area
  up to 0.01 degrees on each axis can return up to 10,000 individual markers
  to distinguish properties at the same location. The thresholds control
  grouping. They do not truncate the hotel count.
- `POST /hotels/search/map/prices` checks one batch of up to 25 visible
  representatives in a dated worldwide catalogue search. The traveller
  selects **Check prices in this area** using the current rate country. Each rate belongs to a specific hotel, occupancy, currency and
  stay. A representative rate is not a minimum across its entire region.
  The existing live read gate applies. The API checks active catalogue
  membership, allows 12 requests per minute and makes at most one supplier
  Search attempt per uncached batch. A separate 30-second inventory cache
  coalesces repeated checks. These responses carry no selectable room tokens.
  Moving the camera never triggers a supplier price check. A dated search
  for a specific destination uses the regular stay search automatically.
- Redis caches grouped catalogue overviews for one minute. Worldwide
  overviews without name or destination constraints can stay cached for
  an hour between imports. The latest sync run and status identify the cache
  version. The browser reuses recently visited areas for 30 seconds.
  The API keeps up to 16 clustered areas in memory for one minute, each
  limited to 256 KiB. Searches by name, hotel or destination bypass this
  viewport cache.

Run `pnpm db:deploy` before deploying the API. Migration
`202612130002_hotel_map` builds the PostgreSQL GiST index concurrently on
the active hotels’ coordinates. It requires no PostGIS extension.

The default browser tile source is subject to the
[OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/).
The map displays contributor attribution and relies on browser caching.
Tile requests include the viewport tile coordinates and site origin.
For high-traffic deployments, set `NEXT_PUBLIC_MAP_TILE_BASE` before the web
build to a self-hosted HTTPS OpenStreetMap tile base serving
`/{z}/{x}/{y}.png`. This value is public. Keep credentials out of it.

**Satellite** only loads imagery after the traveller selects it. The overview
uses [NASA Blue Marble via GIBS](https://nasa-gibs.github.io/gibs-api-docs/).
Closer views use [ESA WorldCover 2021](https://esa-worldcover.org/en/data-access)
Sentinel-2 imagery from [Terrascope WMTS](https://docs.terrascope.be/Developers/WebServices/OGC/WMTSv2.html).
The 10 m imagery is historical and is enlarged above zoom 14. Coverage is
limited over water and at the poles. Satellite services are independent of
`NEXT_PUBLIC_MAP_TILE_BASE`. The person icon opens a
[Google Maps Street View link](https://developers.google.com/maps/documentation/urls/get-started)
in a new tab using only the selected hotel coordinates or the map centre.
Coverage varies by location. These views require no Google API key.

## Persistence, refresh and search

PostgreSQL stores `TboCountry`, `TboDestination` and `TboHotel` static content.
The hotel JSON contains only validated, normalized application `Hotel` fields,
never raw supplier objects, rate tokens, prices or availability. Composite keys
include a SHA-256 scope derived from the assigned endpoint and account username;
staging and production accounts cannot reuse each other's catalogue or suggestion
cache. Each validated work item commits content and its durable checkpoint
atomically. The recurring worker deactivates unseen records only after the complete
run succeeds and the account completeness gate has been verified.

Apply the checked-in migration with `pnpm db:deploy`. It enables PostgreSQL's
`pg_trgm` extension and adds GIN substring indexes plus B-tree prefix indexes.
The database migration role needs permission to install that trusted extension.
Two-character suggestions use prefix search; longer queries use accent-normalized,
case-insensitive substring search. `%`, `_` and backslashes are literal input.

With verified reads and `TBO_CATALOG_SYNC_ENABLED` enabled, a durable job imports
all account-visible countries and their cities/hotels every 15 days. PostgreSQL
stores schedule and task checkpoints, shared concurrency/pacing, fenced leases
and bounded retries. There is no visitor-triggered worldwide import. See the
[worker operations guide](catalogue-sync.md) for completeness gates, optional
single-hotel detail hydration, recovery and admin status/retry endpoints.
`TBO_CATALOG_TTL_SECONDS` defaults to 15 days for remaining explicit/on-demand
content reads. No supplier calls occur when typing into the search box.

`GET /api/v1/hotels/suggestions?query=Dubai&limit=10` returns normalized country,
city and hotel recommendations. Country selections use `type: 'country'` and
`destinationId: 'country:TR'`, for example. The limit is capped at 12; queries shorter than two
characters return an empty list. On opening the picker, a separate opt-in query
`GET /api/v1/hotels/suggestions?featured=hotels&limit=3` reads a small shortlist of
up to four active properties from the local catalogue. Hotel options can include
one validated thumbnail from their saved public images. No supplier call is made
for an initial shortlist or a typed suggestion. Exact numeric identifiers support restoring a
shared search URL. Results are cached in Redis for five minutes; empty results
are not cached while the initial import is running. Cache outages fall back to
indexed database queries and emit safe diagnostics. The legacy destinations
endpoint returns at most 100 cities; typeahead searches all synchronized cities.
Typing a country or city name and submitting directly also works; choosing a
suggestion is optional. Backend matching normalizes capitalization, accents and
whitespace. Turkey and Türkiye are explicit aliases for TR. Ambiguous city or
hotel names require a more specific suggestion rather than an arbitrary property.
When Google Places is configured, the picker groups its hotels and destinations
using the prediction types and structured names from Places Autocomplete. Other
place types appear in “More locations”. Selecting a property resolves the name,
city and country against the local catalogue. An explicit enquiry search can also
return a verified property preference by name and city, without a supplier ID.
The Google response shapes are documented in the
[Places Autocomplete reference](https://developers.google.com/maps/documentation/places/web-service/reference/rest/v1/places/autocomplete).

Stored suggestions and catalogue content remain readable while supplier reads are
disabled; live availability remains gated.

## Browse real hotels before choosing dates

`GET /api/v1/hotels/catalog?query=Turkey&page=1&pageSize=20` accepts an optional
query (up to 100 characters), page and page size. The page size is capped at 50.
Queries can be country names/codes, canonical country selections, city names/IDs
or indexed hotel names/IDs. The normalized response contains `source: 'live'`,
`hotels`, `total`, `page`, `pageSize`, `totalPages` and `syncing`. It contains
static hotel content only: no prices, rate references or availability assertions.
Pagination accepts up to 1,000,000 pages so large worldwide catalogues are not
limited to the previous 10,000-page search bound. Each response still contains
at most 50 hotels.

The live `/hotels` screen uses this endpoint for undated stays. A selected
property’s three alternatives use catalogue data until opened. This avoids
pricing an entire city for each exact hotel search. **View all** opens the city
results for the requested stay.

## Hotel rate country and photos

The site supplies TBO’s required two-letter country automatically. It uses
the first valid ISO country in `X-Vercel-IP-Country`, `CF-IPCountry` or
`CloudFront-Viewer-Country`. Configure the deployment edge to overwrite or strip
client-supplied copies of these headers. Without a country header the browser
uses the IANA time zone, then an explicit region in its language preferences,
then the UK storefront default (`GB`). No GPS prompt or third-party location
lookup is needed. Location is an estimate. **Rates for…** lets a traveller
correct the lead guest’s passport country and refresh results. The change
stays in memory until reload or identity change. Shared links omit the rate
country and ignore values in older links.

For `HotelDetails` only, TBO sometimes returns `CityId: "0"` on a property
with a matching hotel code, valid name and photos. Treat that value as
missing and retain the verified catalogue city. Nonzero destination conflicts
and mismatching hotel codes still fail validation.

Cards near the viewport and open map previews with missing or broken images
use the matching hotel’s detail gallery. At most three fallback detail reads
run concurrently. Opening the property reuses the cached response. The web
image optimiser accepts the TBO image resource path on the approved host
with redirects disabled. A failed optimised request retries the original
URL. Cards and gallery covers skip broken photos and stop after four
consecutive failures. The UI never substitutes a different property’s photo.

An empty browse lists the persisted account catalogue across all countries
and cities. The catalogue list itself never issues supplier requests.
Static hotels appear progressively during
the scheduled import; `total` and pagination can grow while `syncing` is true.
Progress comes from the durable run and survives process restarts. Failed runs
retain last-good content; administrators inspect and retry through the sync status
API. With durable synchronization enabled, static catalogue resolution is database
only, while stay-specific availability still comes directly from TBO.

Complete dates, nationality, occupancy and currency remain required for priced
`GET /api/v1/hotels/search`. That search resolves names in the backend, loads all
the selected country's active cities and requests availability in batches of 100
hotel codes. Catalogue resolution and availability share the configured deadline.
A timeout or failed city/batch rejects the priced search; it never labels a subset
as complete country inventory. Broader countries can need catalogue prewarming or
a more specific city search to finish within that deadline. Inventory cache keys
normalize destination capitalization and accents; country searches retain a
country label rather than the first returned hotel's city.

## Hotel content refresh and maintenance

On 29 October 2026, manual browser E2E checks confirmed that the default
currency/guest URL opens **All hotels**, submitting `tUrKeY` without dates opens
country browsing, and clearing the location restores **All hotels**. Live hotel
retrieval failed: the existing backend returned `INVALID_HOTEL_ID` for
`/api/v1/hotels/catalog`, treating the new catalogue route as a hotel identifier.
That process needs to restart with the rebuilt API. Live pagination could not be
verified without returned hotels. The 248 frontend tests, 91 catalogue/supplier
tests, contract tests and backend build passed; full application commands remain
blocked by the running API's Prisma DLL lock. Browser evidence is recorded in
`test-results/unfiltered-hotels-e2e.jpg`. These are partial E2E results, not a
successful live supplier check.

A further autonomous attempt on 29 October rebuilt the API and reran
`tbo:verify`; it failed at `CountryList` with `SUPPLIER_UNAVAILABLE`. A direct
diagnostic reported supplier DNS `ENOTFOUND` and localhost socket `EACCES`.
The browser independently confirmed that the running API still returns
`INVALID_HOTEL_ID` for the catalogue route. The execution environment also
rejected the request for an unsandboxed connectivity check, so that process
could not be replaced and live E2E remains blocked. This is an execution-access
restriction, not evidence of invalid TBO credentials or a Docker failure.
Native PostgreSQL 17 is already installed in this checkout; the launcher uses
Docker only for a missing dependency such as Redis. No native Redis executable
was found in the inspected installed locations. Replacing Redis with a mock
would not establish a valid live test.

Hotel names become discoverable after the city's static hotel list has been
synchronized. A destination search loads its city catalogue once and reuses it
until expiry. Prewarm important markets before launch rather than waiting for the
first search. Only known, active supplier destinations can be warmed; no city
codes are guessed. Details are persisted for known hotels with the same TTL.
Set `TBO_CATALOG_WARM_CITIES` to comma-separated supplier city IDs for background
startup/periodic hotel imports; its default is empty because IDs must come from
the assigned account. Hotel-name suggestions cover these and previously searched
cities. Broader prewarming uses the maintenance command below.
Transient city-catalogue outages may use the last successful static content;
fresh availability and prices must still come from the supplier read flow.

After `pnpm build`, run the authenticated read-only maintenance command:

```sh
pnpm --filter @hotel/api catalog:sync
pnpm --filter @hotel/api catalog:sync --countries=SA,AE --cities=SUPPLIER_CITY_CODE
pnpm --filter @hotel/api catalog:sync --countries=SA --all-cities --max-cities=100
```

Replace `SUPPLIER_CITY_CODE` with an ID returned by destination suggestions. The
last command warms at most 100 cities, oldest/unpopulated first; repeated runs
advance through the market without fetching every city in one unbounded job.
Use `--force` to refresh fresh content too. The CLI processes cities sequentially,
uses parameterized bulk database writes and prints only aggregate counts/errors.
It does not enable reads or supplier booking/payment operations. Schedule this
command with the deployment's existing job runner when broad hotel-name coverage
is needed; the periodic application refresh discovers countries/cities and warms
only explicitly configured city IDs.

Selecting a hotel recommendation sends its `hotelId` alongside its destination.
The backend confirms that the hotel belongs to that city and searches that exact
property. Availability caches include the complete stay, occupancy, nationality,
currency and hotel selection. Catalogue data never authorizes a booking or a price.

Catalogue transaction tests run only on the dedicated `TEST_DATABASE_URL`, with
unique account scopes and scoped cleanup. Unit tests and synthetic fixtures prove
mapping and failure behavior; they do not certify actual account access or prices.

## Repeatable live browser acceptance

With the updated frontend and API running, use:

```sh
pnpm test:e2e --preflight-only
pnpm test:e2e
```

The preflight verifies the public catalogue route, live data mode and frontend
reachability. It reports a stale API route, disabled supplier reads or denied
network access before trying to launch a browser. The full runner checks real
unfiltered hotels, mixed-case country/city/hotel-name searches, clearing the
location, pagination and a hotel detail page. It uses hotels returned by the
API; it neither mocks inventory nor performs bookings or payments. It waits for
sample results, not completion of the worldwide import.

The full runner stops with `CATALOG_EMPTY` when the live catalogue contains
zero hotels. It uses the workspace Playwright Chromium runtime. Install it once
with `pnpm --filter @hotel/web exec playwright install chromium`, or point
`E2E_BROWSER_EXECUTABLE` at an existing Chromium installation. Environments
using Puppeteer can select its module entry point with `E2E_BROWSER_MODULE`.
The diagnostic preflight also runs against an empty live catalogue and reports
the loaded hotel count without launching a browser.

Optional settings are `E2E_WEB_URL` (default `http://localhost:3001`),
`E2E_API_URL` (default `http://localhost:4001/api/v1/`), `E2E_COUNTRY` (Turkey),
`E2E_TIMEOUT_MS` (90,000; allowed 10,000–300,000), and `E2E_OUTPUT_DIR`.
Each run saves an allowlisted `report.json` and, for completed browser cases,
screenshots beneath `test-results/hotel-live-e2e-*` by default. Failures exit
nonzero; a successful preflight alone is not a browser acceptance pass.

On 29 October 2026 both the preflight and full runner stopped with
`API_UNREACHABLE` (`EACCES`). Reports are in
`test-results/e2e-validation/live-preflight/report.json` and
`test-results/e2e-validation/live-browser/report.json`. Browser checks could
not run from that terminal. The separate in-app browser retry is recorded in
`test-results/live-hotels-retry-e2e.jpg`.

## Verification in this workspace (28 October 2026)

- Root lint and typecheck passed, including Prisma generation.
- The full unit/HTTP test command passed 496 tests; 30 HTTP tests could not connect
  to their local test servers (`EACCES`). The final 42 catalogue/schema tests also
  passed after additional ranking/concurrency regression coverage.
- The API production build passed. The web Turbopack build did not complete;
  the webpack fallback was blocked by filesystem `EPERM` while creating output.
- Dedicated test database migration failed with `P1001`; all three integration
  suites failed at connection setup (25 tests skipped). No ordinary database was
  reset or used as a test database.
- The staging verification command failed at CountryList with normalized
  `SUPPLIER_UNAVAILABLE`; the direct connectivity check identified DNS `ENOTFOUND`.
  Real-account data and end-to-end performance remain unverified.

The checkout initially pinned pnpm 12.14.0 despite its documented pnpm 11 engine
range. The package-manager pin is now aligned to pnpm 11.9.0; application
dependency versions and lockfile entries are unchanged. The earlier checks used
the installed pnpm 11.9.0 through a temporary launcher.

`Start-HotelApp.ps1` provides a user-run Windows setup path when this agent's
execution sandbox cannot access local services. It validates local endpoints,
starts dependencies, builds the API and applies application migrations. The
`-VerifyIntegrations` option also applies dedicated test migrations and runs
integration and supplier checks. `-EnableTboReads` explicitly requests supplier
verification and, on success, catalogue synchronization and reads for the launched
processes. Without that option the configured gate is preserved. Schema checks
alone do not certify pricing semantics; `.env`, booking and payment gates remain
unchanged. The launcher makes no elevation or security-policy changes.
Its PowerShell syntax was checked; full execution still requires a user terminal
with PostgreSQL, Redis and supplier connectivity.
Use a normal, non-Administrator PowerShell: PostgreSQL rejects elevated execution.
Both the launcher and workspace PostgreSQL helper check this before invoking
PostgreSQL. A failed configuration read is reported separately from a configuration
mismatch. The launcher records stage names and completion/failure markers in
`test-results/local-run-*/setup-status.log`, without recording credentials or raw
command output.
The Docker readiness probe checks its exit code on Windows PowerShell 5.1 as well
as newer PowerShell versions, allowing an offline daemon to reach the startup step.
