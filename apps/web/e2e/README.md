# Web acceptance checks

`ui-smoke.mjs` is an **HTTP-only** UI smoke test. It needs a running frontend but
does not need live TBO inventory, a signed-in account, or a browser runtime. It
performs GET requests only and never creates bookings or payments.

```sh
E2E_WEB_URL=http://localhost:3000 pnpm --filter @hotel/web test:smoke
```

The default `E2E_AUTH_MODE=configured` requires anonymous private routes to redirect
to the dedicated sign-in page while preserving their complete return URL. For an
explicitly unconfigured local auth setup, use `E2E_AUTH_MODE=disabled`; that mode
checks the unavailable state and does not claim that authentication was exercised.
`E2E_TIMEOUT_MS` defaults to 30000. `E2E_OUTPUT_DIR` may override the ignored
`test-results/ui-http-smoke-<timestamp>` report directory.

Checks cover public HTML and search form landmarks, shared navigation, dedicated
auth layouts, metadata/canonicals/noindex, rendered local links and fragment targets,
anonymous private-route redirects, initial script CSP nonces, explicit not-found
responses, robots/sitemap responses, and the labelled sample hotel-to-checkout
links. The smoke checks every rendered link's address, follows navigation and
fragment targets, and opens the first and last property and destination search
links on each source page to sample the worldwide catalogue. Next.js can stream a 200 shell before a not-found boundary; the smoke accepts
that only with an explicit 404 boundary and noindex metadata. An unavailable
catalogue may produce a safe 503 sitemap, which is recorded separately from success.

Reports contain assertion names, safe failures, status codes and counts. They do
not save response bodies, cookies, tokens or provider data. The runner does not
follow external links or transmit credentials. Point it at a trusted deployment.

This does **not** establish browser hydration, visual consistency, responsive
layout, keyboard/pointer behavior, interactive form validation, sign-in completion,
theme persistence, successful hotel booking or payment. Exercise those separately
in the browser and in approved provider sandboxes. No successful transaction is
simulated by this test.

`live-hotels.mjs` remains the separate inventory-dependent browser acceptance test:
`pnpm test:e2e`. It requires verified live TBO reads and an installed supported
browser runtime; see `docs/live-hotel-search.md`. The HTTP smoke never invokes it.

## Desktop and mobile browser journeys

From the repository root with the development PostgreSQL service running:

```sh
pnpm db:prepare:mock
pnpm --filter @hotel/web exec playwright install chromium
pnpm test:browser
```

Playwright starts the mock API on port 4115 and the web application on port
3115 and exercises the actual rendered pages in desktop and mobile Chromium.
The suite checks the mock API mode before exercising sample hotel inventory,
and runs alongside the separate live inventory acceptance command. Local runs
can reuse existing matching listeners. Stop another Next dev process in the
same checkout before starting a fresh suite. Screenshots and the JSON result
go into the repository's ignored `test-results/holiday-browser` directory.
CI provisions its own PostgreSQL database and Chromium runtime.

The real-location browser tests check destination and hotel grouping, loaded
photos, satellite views, monthly highs, airport name/code search and the
property preference in the itinerary. To run the enquiry tests against a
separately running local live-mode build, set `E2E_REAL_LOCATION_WEB_URL` to
its origin and run `pnpm --filter @hotel/web exec playwright test
real-location-search.spec.ts --grep 'searches a worldwide city|hotel-only search hands'`.
The signed-in enquiry runner also checks the saved property name and country
against the reviewed itinerary.

### TBO staging hotel rates

Run these read-only checks against the local storefront and API with TBO
staging inventory. They use fresh desktop and mobile Chromium sessions, two
adults and two nights starting 30 days ahead. Set `E2E_WEB_URL` to the
storefront origin (default `http://localhost:3116`) and optionally set
`E2E_TBO_HOTEL_CHECK_IN` to a future date in `YYYY-MM-DD` format. Choose a
stay with available rooms and a property photo. Use a local origin without
an upstream country override to exercise browser time zone detection.
For a hosted preview, set `E2E_VISITOR_COUNTRY` to the expected two-letter
country of the test runner's public IP. A country supplied by the hosting edge
takes precedence over the browser's time zone. Use `E2E_SHOPPING_PREVIEW=true`
to check the tab's saved hotel list on the read-only team preview.

For **Hotel picks for two**, run the comparison on the homepage against
the staging catalogue with the four featured properties available.

```sh
E2E_WEB_URL=http://localhost:3000 \
  pnpm --filter @hotel/web test:staging-hotel hotel-picks.spec.ts
```

The test checks each photo against the corresponding hotel or gallery,
including Hilton Dubai Jumeirah. It verifies that price searches start only
after **Show hotel prices**, that prices match each property's returned
rates and that changing the stay clears prices and updates both room and
holiday links. It also checks that no country picker interrupts the comparison.

For **Hotels**, supply an exact imported property name. Set
`E2E_TBO_HOTEL_CITY` to disambiguate duplicate names and
`E2E_TBO_HOTEL_CURRENCY` to assert the expected currency.

```sh
E2E_WEB_URL=http://localhost:3000 E2E_TBO_HOTEL_NAME='JAZ Aquamarine' \
  pnpm --filter @hotel/web test:staging-hotel hotel-rates.spec.ts
```

The test checks that the London browser sends `GB` in the hotel request
without a country prompt or nationality in the page URL. It verifies the
result photo loads, opens the property, expands all rooms and compares each
room name, board, currency and total with the availability response. It
checks the room actions for the configured staging checkout mode. It then
reopens the same stay from recently viewed hotels, checks the dates and rooms
and clears the history across a reload.

For **Flight + Hotel**, use the full API with Air reads enabled. The test
selects JAZ Aquamarine in Hurghada and Gatwick as the departure airport.
It checks automatic `PK` selection in the Karachi browser, the hotel rates
and preview photo, then opens **View deal** and verifies the actual
`POST /flights/search` for LGW–HRG with the selected dates and party.
Choose an expected Air outcome explicitly. The test skips if
`E2E_TBO_AIR_EXPECTED` is unset.

```sh
E2E_WEB_URL=http://localhost:3000 E2E_TBO_AIR_EXPECTED=fares \
  pnpm --filter @hotel/web test:staging-hotel holiday-rates.spec.ts
```

The `fares` check requires at least one staging offer, visible flight results
and **Change flights**. To reproduce the
[13 December 2026 Air authentication failure](../../../docs/tbo-air-staging.md#staging-diagnosis-on-13-december-2026),
run the recovery check separately.

```sh
E2E_WEB_URL=http://localhost:3000 E2E_TBO_AIR_EXPECTED=authentication-failed \
  pnpm --filter @hotel/web test:staging-hotel holiday-rates.spec.ts
```

This check requires HTTP 503 with `FLIGHT_AUTHENTICATION_FAILED`, a visible
retry option and the correct hotel price. It follows **Continue with hotel
only** and checks the same property, dates and **Add flights** option. A
passing recovery check leaves actual fares unverified.

### Authenticated staging room review

The staging storefront defaults to browsing rates. To enable the protected
review flow, build the web app with `NEXT_PUBLIC_HOTEL_SUPPLIER_ENVIRONMENT=staging`
and `NEXT_PUBLIC_HOTEL_STAGING_CHECKOUT=true`. The signed-in customer can
select a room, recheck its price with TBO and review the returned conditions.
The API checks payment readiness before offering hosted checkout.

With matching Clerk development credentials in the local web environment, run
the following command from the repository root. It selects a refundable room,
creates a temporary Clerk development customer, verifies the return to the
selected rate after sign-in, and matches the displayed quote to the backend
PreBook response. The test stops at quote review by default and removes its test identity. Add `--passengers` to create a staging booking draft, save two test passengers and check that the Payment step reflects the API’s hosted payment availability.

```sh
E2E_TBO_HOTEL_NAME='Mercure Aberdeen Caledonian Hotel' pnpm --filter @hotel/web test:staging-room-review
```

The default local origins are `http://localhost:3116` for the storefront
and `http://localhost:4116` for the API. Set `E2E_WEB_URL` and
`E2E_API_ORIGIN` for another local test stack. The test uses two adults with
GB nationality and a two-night stay starting in 30 days. Use
`E2E_TBO_CHECK_IN` and `E2E_TBO_CHECK_OUT` for a different date pair.

`pnpm test:providers` exercises the transactional path against isolated TBO,
Stripe and email HTTP simulations. Run the real merchant and supplier sandbox
acceptance separately with the credentials and certification details in
[the launch handover](../../../docs/launch-handover.md).

## Clerk development enquiry acceptance

`pnpm test:clerk-enquiry` runs a real Chromium session against the normal local web and API applications. Start them with the same Clerk development instance, the migrated local PostgreSQL database, and matching API CORS and Clerk authorised parties. By default, the web origin is `http://localhost:3116` and the API origin is `http://localhost:4116`. Set `CLERK_E2E_WEB_ORIGIN` and `CLERK_E2E_API_ORIGIN` to change those local origins. Build the web app with `NEXT_PUBLIC_API_URL` pointing to that API's `/api/v1`. The command reads the repository’s `.env` and `apps/web/.env.local`. `DATABASE_URL` must identify the same local database used by the API.

Install Chromium with `pnpm --filter @hotel/web exec playwright install chromium`, or use an installed Google Chrome with `CLERK_E2E_BROWSER_CHANNEL=chrome pnpm test:clerk-enquiry`. The test searches the homepage for a five-night Makkah stay with Manchester and Edinburgh departure options. It verifies the selected dates and airports, creates a unique synthetic user, completes the email OTP, checks the protected return, submits the enquiry, reloads the account and compares the stored itinerary with the original. It removes the created app user, its enquiry and its Clerk identity during cleanup. The shared testing helper keeps the Clerk testing token in memory and limits it to the configured development Frontend API. [Clerk development testing](https://clerk.com/docs/guides/development/testing/playwright/test-sign-up-flows)

## Signed-in hotel, package and flight bookings

From the repository root, run `pnpm test:clerk-checkout`. The command builds the API and contracts, starts temporary PostgreSQL and Redis containers, launches the local Postman supplier and payment simulations, and opens an isolated production build of the web application in headless Chrome. It requires a running Docker engine, the Postman CLI with simulation support, Google Chrome, and a matched pair of Clerk development keys in `apps/web/.env.local` or the shell environment. The runner selects free local ports for the web app and API. Set `E2E_CHROME_CHANNEL` to use a different installed Chromium channel. To watch the traveller and staff complete their bookings in a visible browser, run `E2E_HEADED=true pnpm test:clerk-checkout`.

The browser starts at the homepage, selects a hotel, sets the dates and party, verifies automatic country selection and chooses a room from the results. It registers a disposable Clerk development identity, saves a customer profile, returns to the room, accepts its rechecked conditions and fills the guest form. After the hosted payment redirect, the browser leaves without paying, returns to checkout and verifies that the original session is still unpaid when resumed with the saved guest details.

On the local hosted page, the traveller clicks Pay for the displayed test amount. The simulator marks the session paid, signs a payment completion event and redirects the browser to the success URL that the app originally supplied. After the worker confirms the hotel with the TBO simulation, it downloads the receipt and voucher and checks the booking reference, guest, £120.00 total and property charge in both. It reopens the reservation from Upcoming in My trips and opens the booking from the confirmation email received in the test inbox. The confirmation screenshot and downloaded documents are saved under `test-results/booking-acceptance/`. The temporary identities, containers, web build and browser profiles are removed on completion. [Merchant and supplier acceptance requirements](../../../docs/launch-handover.md)

### Hotel payment and cancellation in Chrome

Run `pnpm test:clerk-checkout --hotels` from the root to test all three hotel
funding modes. It uses the same isolated stack and temporary Clerk development
identities described above. Customer and staff sign-in use Clerk development.
TBO, checkout, agency card retrieval and email delivery use simulations. All
supplier and gateway credentials in the test are synthetic.

For each of `Limit`, `SavedCard` and `NewCard`, the traveller selects a fresh
stay, accepts the price, requests a quiet room and resumes the same unpaid
Stripe session. A signed payment event starts the worker. The test verifies
one £110 supplier reservation against the £120 customer payment, confirmation,
receipt, voucher, My trips and the confirmation link. A staff member offers
a £20 cancellation charge for the simulated reservation. The customer accepts
it. The test checks voucher withdrawal, a single £100 refund, the updated
receipt, all four messages in the local inbox and the final database amounts.
Evidence for each mode goes in `test-results/hotel-e2e/<mode>/`.

Run `pnpm test:providers` for the companion failure cases, including loss of
a checkout or booking response, duplicate work and agency card rejection.

### Full suite with flight and package bookings

Without `--hotels`, the same signed-in traveller then selects a room and a return flight for Dubai.
Both supplier simulators recheck the itinerary. The test compares the reviewed
room, board and flight schedules with the private shortlist, restores the saved
holiday after reloading, and removes it while the enquiry inbox is still empty.
The traveller submits an enquiry separately. The test verifies the saved enquiry,
reloads it, advances the browser clock past the quote expiry, and opens a
review with incompatible return dates to check recovery. The package enquiry
stage takes no payment and creates no reservation.

For the assisted package sale, a second Clerk development user signs in as
a staff member. The harness provisions this role only in its temporary database.
The operator opens the traveller’s enquiry, publishes a GBP 250 group offer
with flight coverage and terms, then records a supplier reservation after the
traveller accepts. The quote reaches the verified account address. The booking
request acknowledgement, confirmation, document notice, receipt and refund go
to the address entered on the offer. The confirmation includes the same public
reference as the customer’s account. The traveller follows the link in the
document email and downloads the issued PDF. The test compares its bytes to the
original and verifies that staff withdrawal removes access. After a GBP 250
hosted payment and a GBP 200 final refund, the account and its emails show the
corresponding amounts.

The standalone flight journey starts at the homepage and searches for a one-way
Heathrow to Edinburgh flight. The traveller selects a vegetarian meal, rechecks
the £130 fare and enters one test passenger. After payment, the queue worker
holds and tickets the simulated airline reservation. The browser follows the
ticket email back to the account, downloads the ticket and checks the passenger
name, ticket number and airline reference against the confirmed trip.

The test starts an isolated Mailpit container. The local Resend simulation
accepts the production adapter’s requests, and the harness uses `curl` with SMTP
support to relay accepted messages to Mailpit. It reads each received MIME
message from the mailbox, checks the recipient, subject, content and account
link, then submits a signed test delivery callback and verifies the stored
delivery status. The test prints the path to `test-results/checkout-inbox-*/index.html`.
Open it after the run to read the messages or download the original `.eml`
files. The same folder contains the traveller’s downloaded itinerary PDF and
screenshots of the package after payment and refund.
The test mailbox has no outbound mail relay. Production sender and inbox
verification is covered in [the launch handover](../../../docs/launch-handover.md).
