# Best Holidays launch handover

Updated 10 December 2026.

## Production launch checklist

**Public sales are pending.** The local `pnpm launch:check --all --require-inputs` audit on 10 December reported eight groups requiring production inputs. Hotel and Air shopping are enabled locally. Supplier booking, hosted payments, transactional email and booking jobs are off in the audited configuration. Run the audit again against the intended deployment. It checks configuration. The evidence in the last column establishes whether customers can complete a booking.

| Done | Owner | Action | Evidence to keep |
| --- | --- | --- | --- |
| ☐ | Agency owner and TBO | Choose which products to open from hotel-only sales, flight-only sales, flight + hotel enquiries and resale of a whole TBO package. Confirm the seller of record, legal entity, sales markets, domain, inventory display rights and who handles changes and refunds. For UK sales, confirm which package-travel and ATOL arrangements apply to that sales model. | Written supplier permissions, applicable financial protection and approved customer wording for each product. [UK package travel guidance](https://www.gov.uk/government/publications/package-holidays-complying-with-regulations-guidance-for-businesses) · [CAA guidance for agents](https://www.caa.co.uk/atol-protection/atol-compliance/requirements-legal-obligations/travel-trade-selling-through-agents/) |
| ☐ | TBO Air and engineering | Resolve the staging login denial from the deployment’s outbound IP. Obtain a token, search return flights across several routes, then complete the eleven TBO certification cases. Capture a redacted log per case. Request the assigned live credentials and endpoints after TBO approves the evidence. | A real fare that survives recheck with rules and any available baggage or meal options, the required booking/ticket records, and TBO’s sign-off. The 10 December login returned HTTP 403 before a route reached Search. [Air certification cases and commands](tbo-air-staging.md) |
| ☐ | TBO Hotels and finance | Resolve the staging booking whose rechecked supplier cost was **GBP 122.18** and whose confirmation reported **USD 156.39**. Confirm the actual agency debit, pricing currency, markup and cancellation terms. Obtain live access and complete hotel acceptance with TBO. | Finance reconciles the room quote, supplier debit and customer charge. Staff can look up a timed-out booking and confirm its status before issuing the voucher. [Settlement case and reference](#provide-these-inputs-when-ready) |
| ☐ | Agency owner and payments lead | Obtain merchant approval for the products and countries you will sell in. Configure the approved merchant, hosted checkout and signed webhook. If selling a whole TBO package, agree its funding, flight inclusion, documents and cancellation terms, and match the issuing agency to the collection account. | An app-linked checkout, verified payment event, payout and refund reconcile to the correct booking and supplier record. Verify merchant eligibility for the business’s jurisdiction. [Stripe travel restrictions](https://stripe.com/gb/legal/restricted-businesses) |
| ☐ | Engineering | Deploy the public domain and TLS, frontend, API, PostgreSQL, Redis, catalogue refresh and booking worker. Configure production Clerk, sender domain, signing secrets and webhook URLs. Keep test and production data, credentials and queues separate. | Sign-in returns to the chosen checkout and a second account cannot open that booking. A receipt and voucher or ticket reach a controlled inbox. A restored backup opens correctly and the worker completes pending work after a restart. [Deployment runbook](deployment.md) |
| ☐ | Operations and customer support | Publish contact details, booking conditions, cancellation/refund terms and privacy policy. Assign an owner for stuck payments, unknown reservations or tickets, failed refunds and undelivered mail. Practise pausing new sales while continuing to service existing customers. | Named staff can find a booking from a request reference, resolve or escalate it with the supplier, and contact the customer. Monitoring reaches the person on duty. |
| ☐ | QA, finance and release owner | Run the multi-destination checks below on desktop and mobile. Exercise expired fares, changed prices, sold-out stays, declined payments, duplicate callbacks and supplier timeouts. After supplier and merchant approval, perform an agreed controlled live pilot for each paid product being enabled. | The itinerary, currency and total match through recheck, payment, supplier confirmation, travel documents and cancellation/refund. Keep transaction references and sign off each product before opening public checkout. |

**What can open separately.** The shopping flow supports catalogue browsing and account-owned enquiries. Hotel-only and flight-only checkout have independent supplier gates. A combined flight + hotel selection currently supports comparison, recheck and enquiry. Staff can sell a whole, agency-quoted TBO package through the separate confirmed-reservation workflow. Instant booking of a self-assembled flight and hotel in a single transaction would require additional supplier agreements and implementation for partial confirmations and refunds. [Booking workflow](booking-flow.md)

### Multi-destination acceptance

Start from the ordinary search, select a property from the results, then open **View deal** and **Hotels**. The app carries the selected property ID, travel dates, party and currency. For flights it resolves the arrival airport from the hotel’s location and known gateways. The holiday departure picker currently covers 29 UK airports. A hotel catalogue entry can have no rooms for the selected stay, and an arrival airport can have no supplier fare for the chosen departure.

| Try | Check before release |
| --- | --- |
| Hotel-only in Aberdeen and Sydney | Find each hotel by name. Match displayed rooms, board, total and currency to the API for that property and stay. Check room photos, facilities, address/map and the return to the original search. |
| Any airport and specific UK departures to Dubai and Hurghada | Check the selected departure, correct arrival airport (DXB or HRG), both flight legs, travel party and currency. Include an overnight arrival and verify that the hotel still covers the requested number of nights. Repeat on a route with a real bookable fare after TBO Air access is restored. |
| A UK hotel, a smaller destination and a sold-out property | Verify the local airport choice, the treatment of ambiguous or missing location data, and room/flight availability independently. Changing properties must remove the previous property’s room and flight choices. |
| Family and multi-room stay | Carry adults, children’s ages and room allocation through search, tabs and price recheck. Confirm the final total and terms for the complete party. |

On 10 December, desktop and mobile browsers each matched all five supplier room offers at Mercure Aberdeen Caledonian Hotel and all five at Hyatt Regency Sydney for 27–29 December 2026. An independent room-content check also passed for Aberdeen and Rove Downtown Dubai. Browser tests with controlled flight data checked the arrival airport and itinerary selection for Dubai, Kullu, Hurghada and London. The running API returned an Air authentication error for Manchester–Dubai as well as Gatwick–Hurghada. TBO must issue a token before either route can return fares. [Repeatable hotel browser test](../apps/web/e2e/staging/hotel-rates.spec.ts) · [Room-content check](../postman/collections/hotel-room-catalogue/hotel-detail.request.yaml) · [Route-parameterised Air check](../postman/collections/holiday-flights/return-fares.request.yaml)

## Current storefront and launch status

On 9 December a traveller signed in on the local storefront and rechecked a
refundable Standard Twin Room at Mercure Aberdeen Caledonian Hotel against TBO
staging. The screen and the supplier-backed quote both showed £107.54 for two
adults staying 8–10 January 2027. The same storefront also accepted a separate
holiday enquiry and preserved the traveller’s selected itinerary after reload.
[Room review](../test-results/customer-booking-20261209/staging-room.log) ·
[Enquiry acceptance](../test-results/customer-booking-20261209/current-enquiry.log)

The 9 December acceptance run used the [temporary public sample](https://worcester-strengthening-alpine-twenty.trycloudflare.com/) for 57 fictional hotels. Its address and availability depended on that run’s Cloudflare Quick Tunnel.

That run’s [temporary account preview](https://harmony-appropriate-advertisements-alice.trycloudflare.com/) used development Clerk and an independent fixture database. A browser signed in, saved and reopened a holiday, updated the profile, saved an individual hotel, reloaded it, signed out and verified that the private routes required authentication. The run used a second temporary tunnel and fixture services.

Open the [local storefront](http://localhost:3000), [hotel search](http://localhost:3000/hotels), [standalone flights](http://localhost:3000/flights) or [holiday planner](http://localhost:3000/holidays?planner=1). Run `pnpm launch:check --all` to inventory the local hotel, Air, package agency, merchant, Clerk, email, customer-policy and domain settings. The command prints missing setting names and active modes. Use `--require-inputs` when missing settings should fail the command.

| Customer action | Implemented flow and verification | Remaining for public sales |
| --- | --- | --- |
| Find and save a hotel | The local catalogue contains 1,530,790 named properties. On 8 December the assigned hotel staging account returned 726 GBP rates at 60 Dubai properties for 7–9 January 2027. A room passed the supplier price and terms recheck. Signed-in users can save hotels across devices. | Obtain public display and booking rights for the named domain, production credentials and confirmed agency settlement terms. |
| Pay for a room and manage the trip | A browser used development Clerk, reused its saved profile, resumed the same hosted payment session and reached the confirmed trip and voucher with simulated providers. The payment, cancellation and refund paths have dedicated database and provider acceptance tests. | Resolve the GBP/USD supplier discrepancy described below. Verify the merchant's test checkout, bank payout, cancellation, refund and delivery to an actual inbox. |
| Search, pay for and manage a standalone flight | The simulated Air journey covers fare review, passenger services, payment, hold, ticket issue, cancellation and refund. The production profile accepts agency-assigned URLs and preserves the environment of historical documents. On 10 December a POST to the assigned staging authentication URL returned HTTP 403. The service received no token. | Confirm TBO Air access from the deployment's public IP. Complete the eleven certification cases, obtain assigned live endpoints, and verify ticketing, changes and refunds with the account. [Air certification](tbo-air-staging.md) |
| Review a flight and hotel together | A signed-in review rechecks both components, the airport, stay dates, party and currency. The simulated Dubai itinerary returned £120 for the hotel and £130 for return flights. A different return day was rejected. The customer can send the selected room, board and flights to the travel team and read the reply in their account. | The component sum is a price comparison. Selling the two components as a newly assembled package would require the agency to contract for the combination and manage partial confirmation and settlement. |
| Resell a whole TBO package | From Admin → TBO package offers, staff publish an agency-verified portal quote. The owner reviews the group price and terms, accepts and requests the booking. Staff verify the complete supplier reservation before a single hosted checkout becomes available. Staff can release customer-copy PDF documents, respond to assistance requests and approve a final refund after matching the supplier settlement. | Confirm public resale rights, seller of record, funding, the sales market and responsibility for a confirmed reservation if the traveller fails to pay. Automatic package inventory and reservation need this agency’s TBO package API or approved white-label product. |
| Receive travel documents and get help | The provider tests exercise receipts, supplier confirmations or tickets, cancellation notices and refunds for both products, signed delivery callbacks and duplicate delivery. Admin operations lists delayed, unknown, bounced, suppressed, failed and complained-about email deliveries by booking. | Configure the verified sender and signed webhook, deliver to a controlled inbox, and staff the support and reconciliation queues. |

The workflow reference lets customers compare flights, rooms and optional extras, see what is included before purchase, and access documents and changes from their account. Best Holidays supports the baggage, meal and transfer information its suppliers return. A selected transfer preference in a holiday enquiry needs confirmation from the travel team. Deposits, instalment terms, independently bookable transfers and travel protection each require a supporting product or commercial agreement. [loveholidays package inclusions](https://www.loveholidays.com/faq/what-is-included-in-booking/) · [loveholidays trip management](https://www.loveholidays.com/faq/log-in-to-manage-my-booking/)

## What to ask your TBO account manager

> We buy whole holidays from TBO and want to resell them to consumers through our own branded website. Which packages and sales markets does our current agreement cover? Can you enable an approved API or white-label booking journey for our account and provide its certification steps? Please confirm how we identify packages that include flights, who collects the customer payment, when our account is debited, how long we can hold a reservation, and how cancellations, refunds and travel documents are handled. For separate hotel and flight sales, please confirm the hotel settlement currency and the Air staging access requirements for our deployment IP.

Use the response to decide which products can open first. A portal-only approval supports staff-assisted resale. Instant online booking of TBO’s packages needs its assigned integration and acceptance tests.

## Try the site

The [real-data storefront](http://localhost:3000) searches 34,247 places across
244 countries and territories, independently verified hotel preferences, and any
imported supplier properties. It shows monthly daytime highs and destination
photography, with labelled satellite views for other cities. Published route
suggestions change with the selected destination. The team confirms availability
for the dates in each enquiry. [Data coverage and sources](location-data.md)

The December acceptance runs used a [sample storefront](http://localhost:3115) with seeded hotel inventory and a separate [account storefront](http://localhost:3116/holidays?planner=1) for development enquiries. These addresses are local to the Mac. After a restart, `pnpm infra:up`, `pnpm db:prepare:mock` and `pnpm dev:mock` start the sample storefront on the repository's usual port 3000. The [development guide](development.md) covers normal account mode.

| Journey | Where to go | What happens |
| --- | --- | --- |
| Find a hotel | Home → Hotels | Type a country, city or property name. Search directly, select a match by keyboard, or clear the destination. Switching products keeps the selected place, length of stay, dates and rooms. Hotel availability also accepts nationality and currency. Without dates the live app browses stored content. Complete searches request availability and backend prices. |
| Browse holiday types | Holiday types | Explore eight themed collections, open a prefiltered hotel search or personalise a suggested trip. |
| Compare options | Hotel results | Filter by budget, board, stars, guest score, property type, area, facilities, room amenities, distance to beach, refunds, transfers or supplier offers where the returned inventory supports them. Sort the results, compare up to three properties and inspect supplied map locations. |
| Find a package | Home → Flights + hotel | Search 29 UK departure airports or use one of seven regional shortcuts. Choose a duration, set a fixed or flexible date and specify rooms and child ages. Matching sample searches include Makkah via Jeddah and Madinah via Madinah airport. The account storefront opens holiday results with those choices. Travellers can check hotel prices and return flights from the results. An open date stays open for enquiries. |
| Plan a two-city package | Plan a two-city trip in the footer | Choose one or two cities, travel dates and flexibility, room occupancy, board, baggage, flight times and transfer preferences. Share an itinerary link, open a hotel search with the dates and rooms for either city, or send an enquiry after signing in. |
| Respond to a traveller | Admin → Package enquiries | Staff can reply to pending plans. The reply appears in the customer’s account. Repeated submissions of the same plan are deduplicated. Sending an enquiry creates no booking or payment. |
| Manage a hotel booking | My trips | View the booking and payment status, accepted conditions, receipt or voucher when available, cancellation quotes and refund history. Administrative access is enforced in the API. |
| Explore checkout without provider access | `/preview/hotels?product=hotel-flights` | Explore sample flight and room choices, transfers, passenger validation and the payment screen. This demo takes no payment. |
| Exercise hotel inventory locally | `pnpm db:prepare:mock`, then `pnpm dev:mock` | The read-only API serves 57 fictional properties in six destinations, including Makkah and Madinah. Its rates, scores and locations are samples. The production API rejects this mode. |

## Hotel catalogue and rates

**The first worldwide TBO staging import completed on 28 November 2026 at
02:12 Pakistan time.** The worker processed every city list returned by the
account, covering 249 countries and territories and 54,063 destinations.
“Where to?” searches 1,530,790 distinct named hotels. The same property can
appear in multiple cities, giving 2,540,707 verified hotel–city listings.
All 56,679 import tasks finished and none failed. The configured refresh
interval is 15 days. Search the [hotel storefront](http://localhost:3116/hotels)
or find the current property count in `data.total` in the
[catalogue response](http://localhost:4116/api/v1/hotels/catalog?pageSize=1).

TBO supplied no usable names for 2,219 hotel codes. Location checks found 144
unconfirmed city assignments across 116 properties. Nine of those properties
are searchable at another confirmed location. In total, 2,326 distinct codes
were withheld from hotel search. [Catalogue verification rules](catalogue-sync.md)

The staging account returned GBP for Aberdeen and Zürich on 28 November 2026.
The storefront labels staging rates. The standard local storefront now runs with
`NEXT_PUBLIC_HOTEL_STAGING_CHECKOUT=true`, so a signed-in traveller can select
a room and review the supplier's rechecked price. Fresh staging installations
default this switch to false. Payment and supplier booking remain off on the
standard local API. If the account currency changes, a
traveller can repeat the same hotel search in the returned currency. The ignored
backend `.env` enables supplier reads and the catalogue worker. The local web
configuration uses `NEXT_PUBLIC_HOTEL_SUPPLIER_ENVIRONMENT=staging` and
`NEXT_PUBLIC_HOTEL_RATE_CURRENCY=GBP`. Run `pnpm dev` for the standard local
development ports. Confirm supplier certification, live credentials, pricing
terms and the account catalogue quota with TBO before public deployment.
[Hotel verification guide](live-hotel-search.md#activate-and-verify-the-staging-account)

## Provide these inputs when ready

On 28 November 2026 a browser selected a refundable Standard Double Room for two adults at Mercure Aberdeen Caledonian Hotel, 28–30 December. A development Clerk sign-in returned to the selected room and the TBO price recheck displayed £132.19 for the stay. [Room selection and price recheck](../test-results/tbo-booking-staging/public-room-review.log)

The isolated acceptance run used a signed event from a local Stripe simulator. The app's worker rechecked the room against TBO and dispatched one real staging `Book` request. The Book response timed out. A lookup using the persisted booking reference returned a confirmed stay without echoing its identity fields. TBO's booking history matched the original client reference to one reservation, and an independent lookup by confirmation number verified **ASKY5N**, the selected room and dates, and `VoucherStatus=true`. Customer funds, merchant settlement and a Stripe-hosted payment were outside this test. [Verified reservation and reconciliation](../test-results/tbo-booking-staging/verified-reservation.json) · [Payment test evidence](../test-results/tbo-booking-staging/payment-proof.json)

**Ask the TBO account team about ASKY5N before enabling sales.** Search and both PreBook calls returned a supplier fare of **GBP 122.18**. The accepted customer total was **GBP 132.19**. The confirmed reservation reported **USD 156.39**. Ask which amount and currency debit the agency's `Limit` balance, what every booking-detail amount represents, and how the agency should verify the accepted GBP fare against the booked cost. The admin operations page shows the original confirmation, the rechecked net fare and TBO's reported amount with each currency. Keep this reservation in reconciliation pending TBO's answer. Automatic customer voucher issuance and refunds require a resolved financial outcome. [Supplier read evidence](../test-results/tbo-booking-staging/supplier-read-evidence.json) · [Booking workflow](booking-flow.md)

The audited local environment contains development Clerk and TBO staging access. A separate Stripe sandbox recorded a £1 hosted test payment and delivery of a signed event. The event had no application booking reference. A Resend test message reached the agency’s Gmail and was moved from Spam to Inbox. Verify the complete booking, payout and document-delivery journey using the accounts and domain intended for launch. [Sandbox evidence](../test-results/provider-sandbox-20261209/index.html)

The customer checkout uses a Stripe-hosted payment page. A verified payment allows the worker to book the room with TBO. TBO's agency credit limit and the traveller's Stripe payment are separate.

**To complete a customer checkout with the agency's payment sandbox**, grant access to its Stripe sandbox or put the sandbox server key in `STRIPE_SECRET_KEY` in the backend secret store. For local testing, the Stripe CLI can forward events to `http://localhost:4116/api/v1/payments/webhooks/stripe`. Set `STRIPE_WEBHOOK_SECRET` to that listener's signing secret. For a hosted test environment, use the signing secret for its registered HTTPS endpoint. The app handles the four Checkout Session snapshot events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` and `checkout.session.expired`. [Stripe sandbox keys](https://docs.stripe.com/keys) · [Stripe webhook setup](https://docs.stripe.com/webhooks)

**For public hotel sales**, provide the business and hosting, TBO, payment, identity and email inputs in the table below. The final rows apply to packages and standalone flights. Store credentials in the appropriate secret manager. The engineering team can set the feature switches, wire the callbacks, run the tests and deploy once that access is in place. The backend pairs `TBO_SUPPLIER_ENVIRONMENT=staging` with a Stripe test key and `TBO_SUPPLIER_ENVIRONMENT=production` with a live key when Stripe checkout is enabled. The production TBO profile needs its assigned live endpoint and credentials. On 28 November, `pnpm launch:check` reported six groups requiring production inputs. [Configuration inventory](../test-results/tbo-booking-staging/launch-inputs.log)

| Owner or service | Inputs or decision | Acceptance before live sales |
| --- | --- | --- |
| Business and host | Confirm the exact production domain, grant DNS and hosting access, and supply the support mailbox and approved booking, cancellation and privacy terms. | Deploy the web and API behind HTTPS with durable PostgreSQL, Redis and the booking worker. Test restore and job recovery. Match the public origin across the web app, API and Clerk. Publish the policies and support details through `CUSTOMER_TERMS_URL`, `CUSTOMER_PRIVACY_URL` and `CUSTOMER_SUPPORT_EMAIL`. |
| TBO Hotel v2.1 | Obtain TBO's production sign-off, live HTTPS endpoint and agency credentials. Confirm `Limit` funding, sales currency, tax and fee treatment, allowed markup, and any network allowlisting. Ask TBO to confirm that this agency agreement permits public direct-to-consumer rate display and reservations on the named domain. TBO's published portal terms restrict this channel. [TBO agency terms](https://api.tbotechnology.in/termsandconditions.aspx) | Verify production reads with the assigned credentials, then verify room and price recheck, booking lookup, cancellation and recovery against the account's acceptance criteria. Keep staging and production accounts separate. |
| Customer payments | Confirm Stripe has approved this agency's hotel reservation services. Its UK restricted-business list includes travel reservation services. Supply the approved merchant account, payment methods and settlement account, with separate live server and webhook secrets. If another travel acquirer holds the approval, provide its integration details for a new payment adapter. [Stripe UK merchant eligibility](https://stripe.com/gb/legal/restricted-businesses) | Complete a provider sandbox checkout, duplicate webhook delivery, failed or late payment and partial refund. Confirm status in both systems, then configure the live webhook at the production API's `/api/v1/payments/webhooks/stripe` and start the worker. Klarna and PayPal require merchant eligibility. |
| Identity | Production Clerk domain, matching live keys and authorized frontend origin. | Verify email and configured social sign-in, redirect to the original checkout, ownership isolation, and a named staff admin. The local account test used the existing development instance and a disposable test identity. |
| Transactional email | Confirm the sender address and grant access to its Resend account and domain DNS. Configure `RESEND_API_KEY`, `EMAIL_FROM` and `RESEND_WEBHOOK_SECRET`. | Deliver the receipt and confirmation to a controlled inbox. Verify signed delivery and failure events at `/api/v1/notifications/webhooks/resend` and monitor undelivered messages. |
| TBO Packages | Ask the account manager for the agency’s package portal access, documented API or white-label scope, allowed customer channels and selling countries, payment collection, settlement, liability for unpaid confirmed reservations, and cancellation rules. TBO advertises real-time packages with hotel and sightseeing choices. Check flight inclusion on every quote. [TBO Packages](https://www.tbo.com/tbo-packages) · [TBO hotel agency payment model](https://www.tboholidays.com/xml_api.aspx) | Verify a complete quote, request, confirmation, customer payment, travel documents, final cancellation settlement and refund against the agency account. Match the private agency ID and actual merchant account before enabling collection. |
| Standalone TBO Air | TBO Air staging access has been issued. The server requires access from its public egress IP. | Complete the [Air certification cases](tbo-air-staging.md), including issue, release and refund. |

The reference storefront offers seasonal campaigns, deposit instalments, a price promise and proprietary ratings. These require commercial terms, fulfilment and data rights specific to Best Holidays. [Reference storefront](https://www.loveholidays.com/) · [Reference search](https://www.loveholidays.com/holidays/)

Best Holidays uses its own layout and supplied brand. Optional Google Places suggestions use `GOOGLE_PLACES_API_KEY`. To offer marketing emails, set `CUSTOMER_NEWSLETTER_URL` to the business’s public signup form, then verify consent, subscription and unsubscribe with the selected mailing service.

Hotel facilities, boards, room amenities and special offers come from the returned inventory. The supplied TBO contract provides coordinates and facility descriptions but no structured airport distances, minimum guest age or accessibility certification. Filters for those attributes, third-party review scores, ski or villa collections with verified inventory, and travel protection claims need their own data, licences or business agreements. [TBO hotel content fields](../apps/api/src/modules/tbo/API_REFERENCE.md#hoteldetails)

## Verification and repeatable commands

| Command | Evidence |
| --- | --- |
| `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` | Repository checks and production build. The 8 December test run passed 871 checks across the API, web and shared contracts. Four provider-dependent cases were exercised in the separate provider run. |
| `pnpm --filter @hotel/api db:test:deploy` then `pnpm test:integration` | PostgreSQL migrations on a dedicated test database. 98 database checks passed, including concurrent sign-in, quote ownership, payment recovery, package offers, private PDF delivery and support. Five provider journeys run separately. |
| `pnpm test:providers` | 42 checks and five authenticated journeys passed against loopback TBO, Stripe and Resend stand-ins. They exercised hotel confirmation, airline ticketing, duplicate and late payment events, recovered checkout, package receipts and verified full and partial refunds. |
| `pnpm test:browser` | On 9 December all 80 Chromium cases passed across desktop and mobile, including selecting Hotels before the page scripts finished loading. The suite used isolated sample inventory and the local catalogue storefront for the real-location cases. [Browser report](../test-results/customer-booking-20261209/sample-browser-final/report.json) |
| `E2E_WEB_URL=http://localhost:3116 pnpm --filter @hotel/web test:smoke` | 44 HTTP checks passed against the production web build with Clerk configured. They covered public and private routes, CSP nonces, metadata, local links and error routes. Substitute the actual origin for other environments. |
| `pnpm test:clerk-enquiry` | Exercises registration, email-code verification, the sign-in redirect and the saved enquiry with a development identity. Checks that the itinerary in PostgreSQL matches the one reviewed in the browser, then removes the test records. |
| `pnpm test:clerk-checkout` | A signed-in traveller paid £120 for a hotel, £130 for a ticketed flight and £250 for a staff-confirmed package. The browser resumed the unpaid hotel session, opened emailed booking links, downloaded the hotel voucher, flight ticket and package itinerary, and verified a £200 package refund. A local SMTP mailbox received ten distinct messages through the simulated Resend delivery path. TBO and Stripe used loopback simulations. [Customer booking report, documents and email archive](../test-results/customer-booking-20261209/index.html) |
| `pnpm --filter @hotel/web test:staging-hotel` | On 28 November the desktop and mobile browsers selected Mercure Aberdeen Caledonian Hotel and Hyatt Regency Sydney from the worldwide TBO catalogue. Each returned five GBP rates for 27–29 December 2026. The browser matched every displayed room and total against the application's TBO-backed response. [Aberdeen results](../test-results/tbo-worldwide/staging-property-rates.log) · [Sydney results](../test-results/tbo-worldwide/sydney-final-staging-rates.log) |
| `pnpm launch:check` | The initial hotel-only provider inventory lists which production settings need input. On 8 December, the full `--all` inventory reported eight groups: TBO Hotels, TBO Air, TBO Packages, merchant, identity, email, customer support and policies, and hosting origins. [28 November report](../test-results/tbo-booking-staging/launch-inputs.log) |

The signed-in package check started on the homepage, selected Manchester and Edinburgh for a five-night Makkah stay, completed the development email-code sign-in, and verified the saved dates, both airports and the itinerary in PostgreSQL after browser reload. The test account and enquiry were removed after the run.

The release evidence on this Mac includes the [signed-in checkout log](../test-results/inline-search/checkout.log), [desktop and mobile browser report](../test-results/holiday-browser/report.json), [production web checks](../test-results/inline-search/http-smoke/report.json) and [live catalogue result](../test-results/inline-search/live-catalogue/report.json). The commands above regenerate the checks.

The automated provider regression suite uses controlled TBO, Stripe and Resend responders. Airline ticketing, production hotel sales, merchant settlement, email delivery and public DNS deployment each require separate verification. The dependency audit retains the existing documented Prisma CLI tooling exception.

[Hotel supplier integration](../apps/api/src/modules/tbo/INTEGRATION.md) · [Deployment](deployment.md) · [Web acceptance](../apps/web/e2e/README.md) · [Booking and recovery](booking-flow.md) · [Dependency audit exception](security-dependencies.md)
