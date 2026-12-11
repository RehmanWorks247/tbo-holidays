# TBO Air staging

The Flights navigation link opens `/flights` for one-way and return itineraries. The traveller selector groups adults, children, infants and cabin class. Travellers can search by airport or city, compare schedules and fares, review airline rules, add supported baggage and meals by passenger, and pay for an accepted quote through Stripe test checkout or direct PayPal sandbox checkout. Account flight bookings expose payment and ticketing status. The holiday planner passes airports, dates and party into flight search and links to the corresponding hotel search. Flights and hotels have separate quotes, payments and cancellation terms.

Airport suggestions use a bundled public-domain snapshot of 4,134 scheduled airports with IATA codes, city names, countries and coordinates. Refresh it with `python3 apps/web/scripts/refresh-flight-airports.py`. [OurAirports data](https://ourairports.com/data/)

Holiday searches use the hotel's country and its known destination gateway where available. For other hotels with coordinates, the search uses scheduled land airports within 100 km straight-line distance, preferring the hotel's city and then the closest airport. Without coordinates it requires a single matching municipality in the same country. The distance limit applies to airport matching. The supplier checks actual flight availability for the requested dates.

## Connect a staging instance

1. Apply the repository migrations to the intended staging PostgreSQL database with `pnpm db:deploy`. Run Redis and the full API runtime. The read-only hotel preview uses a different application module.
2. Supply `TBO_AIR_USERNAME`, `TBO_AIR_PASSWORD` and `TBO_AIR_SERVER_IP` in the server environment. The IP is the server's public IPv4. TBO also receives the end-user IP on shopping requests. Configure trusted proxy hops to match the deployment. Air has a separate daily agency token, shared across workers using Redis. The staging kit fixes the supplier URLs in the adapter.
3. Run the shopping probe below from the staging host. It requests a session, searches for matching inventory, then retrieves the current fare, rules and special services. It uses the account's requested currency and writes a private diagnostic file. The default departure is 30 days ahead. Select a route, date and currency supported by the account.
4. Once the account returns verified inventory, set `TBO_AIR_READS_ENABLED=true` on the staging API. To test a purchase, configure Clerk, Stripe test credentials, the signed Stripe webhook and durable jobs, then enable `TBO_AIR_BOOKINGS_ENABLED`. Set `TBO_AIR_RELEASES_ENABLED` independently to exercise release of an eligible held reservation. The separate `TBO_AIR_REFUNDS_ENABLED` gate enables the assigned full-ticket refund queue. The Air settings in `.env.example` default off.
5. Restart the API after changing its environment. Open `/flights` on the storefront pointed at that API. Use the protected account flow to review fares and test checkout. The redirect from the payment provider returns to the flight booking. Ticket availability follows verified supplier booking details.

```sh
pnpm --filter @hotel/api tbo:air:verify --case 6 --origin LHR --destination JED --currency GBP
```

On 10 December 2026, the Gatwick–Hurghada staging probe timed out after 30 seconds during Authenticate. A separate HTTPS POST to the assigned authentication endpoint returned HTTP 403 with an HTML access-denied response. The configured server IPv4 matched the outbound public IPv4. No agency token was issued, so TBO received no fare search for this itinerary. Earlier staging checks on 6 and 8 December also failed during authentication. TBO US needs to confirm that the agency and its outbound IP can use the assigned Air endpoints. [TBO Air authentication requirements](https://dealint.tboair.com/APIDocument/Authentication.aspx)

To check the holiday page's fare request through the running local API, use `postman collection run postman/collections/holiday-flights`. The default request checks Gatwick to Hurghada for two adults, returning after seven nights. Override `departureDate` and `returnDate` with `--env-var` to test other dates. A successful inventory response can contain zero offers. To verify the distinct HTTP 503 returned when the Air login fails, add `--env-var expectedResult=authentication-failed`. This mode verifies the error response only.

## Configure the certified agency account for live sales

After TBO approves the certification cases and supplies production access, deploy
a separate production database, Redis instance and agency credentials. Apply the
checked-in migrations. Set `TBO_AIR_ENVIRONMENT=production` in the API and
worker environments. Configure the following HTTPS routes from the agency’s
production assignment.

| Server setting               | Assigned route                                                  |
| ---------------------------- | --------------------------------------------------------------- |
| `TBO_AIR_AUTH_URL`           | Full ValidateAgency URL                                         |
| `TBO_AIR_INVENTORY_BASE_URL` | Service root for Search, FareRule, FareQuote and SSR            |
| `TBO_AIR_BOOKING_BASE_URL`   | Service root for Book, Ticket, GetBookingDetails and ReleasePNR |
| `TBO_AIR_REFUND_URL`         | Full RefundApi URL when enabling ticket refunds                 |

Use the approved server IPv4 address and verify production inventory, fare rules,
currency and recovery with TBO before enabling booking. Production checkout
requires live credentials for the selected payment provider, its verified webhook, enabled Air reads and
durable jobs. Hotel and Air sales sharing one Stripe account must use compatible
payment modes. The certification CLI accepts only the staging profile.
Search and quote responses identify the supplier environment. Each quote
retains its environment for future receipts, tickets, account views and email.
Earlier records are staging bookings. Keep the staging deployment available to
reconcile or service its own outstanding reservations.

## Customer journeys and recovery

The API prices each complete itinerary in checked integer minor units. It caches a private supplier selection behind an expiring offer ID, binds the reviewed itinerary to the signed-in account, and consumes the accepted quote once. At the quote deadline the storefront stops offering checkout. A durable job closes any open, unpaid Stripe session and checks whether payment settled at the deadline. A selection change requires a fresh quote. A return search that yields only separate one-way fares requires separate searches. The storefront shows the airline's local times.

The regular GDS path holds the itinerary, verifies its details and then submits Ticket. Eligible low-cost fares use direct ticketing. A successful payment creates durable fulfillment work and a receipt email in the same database transaction. A persisted dispatch marker fences each external operation. On a lost reply, a duplicate delivery or a pending supplier status, recovery checks the original reservation. A confirmed hold, a confirmed ticket, a pending lookup and money refunded are distinct states. Outbox failures and bookings needing attention appear in admin operations.

The ability to search a fare is broader than the ability to sell it. The adapter checks the quoted fare type and mandatory passenger data, availability of supported ancillary choices, and the itinerary and currency. Agency-specific fares, seat selection and supplier-required fields outside the supported forms need agent assistance. Changes to an accepted itinerary, rules or price require review. A pre-dispatch failure with verified payment and no supplier effect schedules a customer refund. A held or ambiguous reservation requires reconciliation before any refund.

## Cancellations and receipts

The booking owner can download a test payment receipt and, once every passenger has a verified ticket number, an itinerary with the PNR and passenger tickets. The cancellation flow records the customer’s request and their acceptance of a specific, expiring penalty quote. For an unticketed hold, the worker verifies the hold, claims release once and checks GetBookingDetails for release of the same reservation.

For a ticketed booking, staff can request a supplier credit quote when all passenger and sector IDs match. The customer approves the retail cancellation charge. TBO’s agency credit and the customer refund are recorded separately. After approval, the worker rechecks the supplier credit and submits one full-ticket cancellation request. An operator verifies final settlement against the original booking and accepted terms before a gateway refund is queued. A lost reply goes to settlement review. Cases without matching supplier IDs or verifiable terms use the operator workflow. [TBO refund examples](https://dealint.tboair.com/APIDocument/SampleJson.aspx)

## Certification runs

Use a dedicated staging application, database, Redis queue and test passengers. The case capture command starts the same API, auth, Stripe webhook and durable worker used by the storefront. Bind it to loopback and point the test storefront at that port. Start one capture process for one case at a time, exercise the matching itinerary and stop the process after the final booking lookup. With a valid cached agency token, the supplier receives authentication only on the original session creation. Keep that original case's authentication evidence available when the token is reused.

```sh
pnpm --filter @hotel/api tbo:air:verify --case 6 --serve
```

Each attempt gets a separate `.local/tbo-air-certification/case-NN/<attempt>/operations.ndjson`. The file contains operation names, request and response projections, timestamps, durations and status information. Booking, ticket and lookup operations appear only when exercised. Credentials, reusable result keys and personal data are excluded. The protected booking and ticket document supply the test PNR and ticket numbers for the case. Review the evidence locally and agree any additional field requirements with TBO before sharing through its approved channel. The shopping probe alone covers only the read steps. No command uploads logs or marks a case approved.

| Case | Journey to exercise                                                                               |
| ---- | ------------------------------------------------------------------------------------------------- |
| 1    | Low-cost, nonstop one-way, two adults                                                             |
| 2    | Low-cost, nonstop one-way, two adults, one child and one infant                                   |
| 3    | Low-cost, one-stop return, one adult, one child and one infant                                    |
| 4    | Low-cost, one-stop one-way, one adult, one child and one infant, with additional baggage and meal |
| 5    | Low-cost, one-stop return, two adults, one child and one infant, with additional baggage and meal |
| 6    | GDS, nonstop one-way, two adults                                                                  |
| 7    | GDS, one-stop one-way, two adults, one child and one infant, with meal                            |
| 8    | GDS, nonstop return, three adults                                                                 |
| 9    | GDS, one-stop return, two adults, one child and one infant, with meal                             |
| 10   | GDS price or schedule change during Book or Ticket                                                |
| 11   | In-progress supplier outcome on low-cost and GDS itineraries, followed by GetBookingDetails       |

For cases 10 and 11, arrange the supplier test condition with TBO. Capture both carrier types separately for case 11. Keep failed attempts and re-run only the affected case. TBO reviews the case JSON and reservation identifiers and provides approval and live access separately. [Official certification guide](https://dealint.tboair.com/APIDocument/Certification.aspx)

## Reproduce the local checks

`pnpm test:providers` starts loopback Postman simulations and exercises the real API, supplier adapter, signed test payment webhook and PostgreSQL writes. It requires the Postman CLI, Redis and a migrated dedicated test database. `pnpm test:integration` covers ownership, concurrent intent/checkout, payment delivery, ticketing, refunds and reconciliation against that database. The fictional inventory in the provider simulation is available only to tests.

```sh
pnpm --filter @hotel/api db:test:deploy
pnpm test:integration
pnpm test:providers
```
