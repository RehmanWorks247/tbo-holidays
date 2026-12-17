# Architecture

The platform is one Next.js customer application and one NestJS modular monolith.
PostgreSQL owns durable hotel content, customer data and financial state. Redis
holds short-lived search references/caches and BullMQ delivery. Integrations are
implemented behind provider interfaces and remain disabled until configured and
verified for the actual merchant/supplier accounts. A successful build does not
certify live operation.

## Boundaries

| Location                                          | Responsibility                                                                         |
| ------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `apps/web/src/app`                                | Routes, access layouts, server rendering, metadata and sitemap handlers                |
| `apps/web/src/features`                           | Search/details, authentication, account/favorites, checkout, trips and admin UI        |
| `apps/web/src/components/ui`, `components/shared` | Primitives and cross-feature layout                                                    |
| `apps/web/src/services/api`                       | Validated API clients; server reads contain public hotel data only                     |
| `apps/api/src/modules/auth`, `users`              | Clerk verification, internal roles, owned profiles/favorites and package enquiries                           |
| `modules/hotels`, `search`, `pricing`             | Public hotel transport, Places selection, availability, checked prices/quotes          |
| `modules/tbo`                                     | Supplier HTTP/wire schemas/mapping and durable static catalogue synchronization        |
| `modules/bookings`, `customers`                   | Owned booking intents, guests, fulfillment, reconciliation, cancellation and documents |
| `modules/payments`                                | Hosted checkout, signed events, lookup and refunds                                     |
| `modules/notifications`                           | Durable transactional email and authenticated delivery events                          |
| `modules/admin`                                   | Operator visibility and controlled retry                                               |
| `apps/api/src/jobs`                               | Database outbox publication and financial workflow dispatch                            |
| `packages/contracts`                              | Public Zod schemas and inferred types; never database records or raw supplier DTOs     |

Controllers validate and delegate. Domain services own business rules and use
Prisma directly. Route files compose features; the frontend never accesses
Prisma or decides authoritative totals, availability, ownership or booking status.

## Hotel content and live inventory

The durable catalogue worker imports every country visible to the configured TBO
account, then its cities and city-scoped hotel content. An optional detail pass
hydrates each hotel using a separate `HotelDetails` request. PostgreSQL persists
a 15-day schedule, runs, checkpoints and fenced task leases. An interrupted run
resumes; multiple API replicas share concurrency/pacing limits. The financial
`JOBS_ENABLED` switch is separate from `TBO_CATALOG_SYNC_ENABLED`.

Upserts validate identities and normalized content. Published content remains
available during failures. Missing records are retained unless complete-response
semantics have been explicitly verified; even then deactivation follows only a
fully successful run. Supplier/account hashes scope catalogue records and caches.
See [catalogue synchronization](catalogue-sync.md) for quotas, detail hydration,
retries, catch-up behavior and operator controls.

Public browse/suggestions read the stored catalogue and never initiate a worldwide
supplier import. Stored content remains readable when supplier reads are off.
Names are normalized for capitalization/accents. Hotel details may enrich content
through the existing separately gated detail path. A five-minute suggestions
cache and the static content TTL are independent from rates.

The web app resolves a default country for hotel pricing from the visitor’s
location. A traveller can correct it in the current identity’s query scope.
Currency and site language controls have no effect on the rate country.
The browser omits it from shopping links and supplies it to availability and
map price requests. The API retains the original market for rate rechecks and
returns it as `rateCountry` on owned quotes so room comparisons survive sign-in.
[Country detection and hotel previews](live-hotel-search.md#hotel-rate-country-and-photos)

Dated availability is always stay-specific: destination/hotel, dates, nationality,
room occupancy and currency. Search batches supplier codes with bounded concurrency
and a shared deadline, then prices/filters/sorts/paginates the complete result.
The unfiltered live cache lasts 30 seconds. A failed batch never becomes a partial
priced result advertised as complete. The browser gets opaque random rate IDs;
private supplier tokens remain in Redis with their original 15-minute lifetime.

Recheck calls PreBook and persists an owned immutable quote with complete price,
room occupancy, refundability, policy and rate-term snapshots. Its lifetime is
capped by both `QUOTE_TTL_SECONDS` and the original rate expiry. Customers review
and explicitly accept current conditions and mandatory property charges before
creating the booking intent. No 15-day catalogue import stores authoritative rates.

All public money uses integer minor units and checked bounds. Supported sale
currencies are USD, EUR, GBP, AED, PKR and INR. Backend pricing applies markup,
taxes/fees once and the supplier selling floor; no implicit FX conversion exists.
The account-specific inclusive-tax and supplement interpretation still requires
supplier verification.

## Customer identity and experience

Clerk verifies sessions; internal users are provisioned only after verification.
The API's default authentication guard and ownership queries protect personal
objects, and internal database roles protect admin operations. Next middleware
preserves the requested protected URL through sign-in. Client session boundaries
remove private screens on sign-out, and query caches remount on identity changes.
Public and protected routes share one site shell. The application renders its own
sign-in, registration, password and verification forms. Clerk's frontend SDK
handles credentials, email codes, Google OAuth and session activation. The
/sign-in/sso-callback route handles the return from Google and continues pending
verification on the local form. Account creation requests the fields configured
by the instance, including a password when required. Returning customers can
switch between available password and email-code methods. Password recovery
verifies a distinct reset code, requests a new password, signs out other
sessions, then resumes any required second factor before account access. Personal-account
deployments use email verification codes and the Google social connection.
Static labels use the selected site language. Unknown required registration
fields and unsupported policy changes show a recovery message while the
account remains restricted. Verify the same instance settings and OAuth
credentials on the production domain before release. Clerk's standard browser
loader presents Protect verification if challenged during an operation. The
OAuth callback handles provider-return challenges, and the email form provides
the CAPTCHA mount required by legacy bot protection. A headless or blocked
security loader that leaves a Protect check pending shows recovery and keeps the
session restricted. Device-trust and second-factor checks offer the available
email, SMS, authenticator or backup code methods. Mandatory organization
selection and new MFA enrollment require their own customer flows before enabling
those policies for this personal-account application. Local return destinations
survive account creation and session expiry. External URLs and auth loops fall
back to the account.
Request CSP nonces reach both the theme initialization and Clerk loader scripts.

Favorites use owned PostgreSQL rows and a unique user/supplier/hotel constraint.
PUT is idempotent; DELETE only removes that user's row. The service caps favorites
at 1,000 and supplies paginated hotel snapshots plus a membership ID list. A
signed-out save resumes after authentication. Homepage editorial inspiration
remains separate visit-only UI state; it is not an account hotel favorite.

Trips have server-paginated all/upcoming/current/past/cancelled views. Booking
details expose safe accepted terms, contacts, status history, payment/refund
amounts and confirmed references. Receipt/voucher downloads enforce ownership
and eligibility and return escaped, non-cached printable HTML. A payment receipt
never represents supplier confirmation. Cancellation requires a verified current
penalty, customer acceptance and supplier-confirmed outcome before local finality.

## Payments, installments and messages

Hotel checkout uses the Stripe adapter with card payments and a required billing
address on the hosted page. The API charges the accepted total in one payment.
The direct PayPal adapter supports flight checkout and the original merchant’s
existing PayPal payments. Other products may offer additional Stripe-configured
methods subject to eligibility. All fulfilment requires verified full payment.

The hotel quote stores the selected agency funding mode, account and source
fingerprints, net amount and currency as private supplier metadata. Agency
credit is the default. For either agency card mode the TBO adapter alone reads
an existing Stripe Issuing virtual card. Only the worker holding the booking
dispatch claim requests the sensitive fields. Customer checkout and supplier
settlement have separate credentials and data. See [hotel funding and recovery](payment-api.md#hotel-checkout-and-agency-settlement).

Webhook signatures are verified against original bytes before durable writes.
Amount, currency, provider identity and the original reservation must match.
Payment and supplier states remain separate. Stable keys, persisted dispatch
boundaries and reconciliation protect against duplicate effects. Full and partial
refunds preserve the original charged amount and expose the actual refunded sum.
See [booking flow](booking-flow.md).

Resend sends payment receipts, supplier confirmations, cancellation notifications
and completed-refund messages through durable delivery records and the outbox.
Exact payloads and stable keys are retained for safe retry within the provider's
retention window. Older ambiguous sends require operator review. Signed Svix
webhooks update delivery/bounce/complaint status without treating send acceptance
as delivery. The [Resend setup guide](booking-flow.md#resend-setup-and-email-preferences) covers the development simulator and live domain checks. EmailPreferences records verified-address opt-ins and an opaque unsubscribe token. EmailDeal holds the original campaign copy and expiry. Scheduled outbox rows and a bounded checkout scan reuse the same delivery worker. No browser total, passenger form entry or raw supplier identifier drives promotional emails.

## Google location search and discoverability

Location search can operate without Google. The booking API serves a bundled GeoNames
directory with NASA monthly climate data and independently verified enquiry hotels.
The traveller chooses between destinations and named properties in the storefront.
Only imported supplier entries carry supplier hotel identifiers. Name-only preferences
remain enquiries throughout the planner and customer account. [Location data and refresh procedure](location-data.md)

Google Places autocomplete uses server-only credentials, bounded requests and a
session token spanning suggestions and selection. A verified catalogue match can
open a supplier search. A resolved location or property outside the catalogue can
be requested as an enquiry preference. The local directory remains available
when Google is disabled or unavailable. The picker groups predictions by type
and displays Google Maps attribution. The application keeps bulk Google content
out of the supplier catalogue.

Hotel and destination pages render normalized content on the server. Canonical
URLs, page metadata, Hotel JSON-LD and crawlable links support discovery without
embedding stale prices. Partitioned sitemap endpoints consume a lightweight
DB-only hotel index. Private, authentication and demo routes are excluded from
indexing. Set `NEXT_PUBLIC_SITE_URL` before deployment; localhost is a development
fallback. Search visibility and rankings cannot be guaranteed by code changes.

## Security, operations and limits

The web sets a nonce-based script CSP, frame denial, nosniff, referrer policy and
permissions policy; production also sets HSTS. Clerk's configured host, Protect
and challenge services are allowed explicitly. API Helmet/CORS, request validation,
server-generated request IDs and allowlisted logs protect transport boundaries.
Guests, secrets, tokens and provider payloads must never enter logs. Private pages
and booking documents are non-cacheable.

`TRUSTED_PROXY_HOPS` defaults to zero. Set it only for a verified proxy topology
that blocks direct untrusted access. Application throttling remains per-process;
a distributed deployment also needs gateway/shared abuse and supplier-quota limits.
Operators can inspect durable catalogue progress, pending/exhausted outbox work,
reconciliation, refunds and cancellation requests; retries retain original effect
identities rather than deleting reservations.

Repository tests establish code behavior with controlled fixtures and a dedicated
test database. Go-live still requires verified TBO contracts/completeness, supplier
certification, merchant method approval, signed live/sandbox webhook exercises,
email deliverability, deployment TLS/backup/restore/monitoring, privacy/retention
policies and operational recovery drills. The explicit mock composition is
read-only, isolated from real transactional records and rejected in production.

## TBO Air

`modules/flights` owns expiring search selections, account-owned fare quotes and the flight booking lifecycle. `modules/tbo` owns agency authentication, supplier DTOs, ancillary mappings and the airline-specific Book, Ticket and lookup sequence. Flight orders reuse checked pricing, hosted payment, refunds, the outbox and transactional email. Database constraints bind each payment and refund to exactly one hotel booking, flight booking or verified TBO package. Each email delivery has one owner, which can also be an account for lifecycle notifications. The storefront and planner use the public flight contracts. [Staging setup and verification](tbo-air-staging.md)

For `POST /flights/search`, an optional `searchSessionId` UUID lets the browser
resume one interrupted search. The API coalesces matching in-flight searches
and keeps successful public results for at most 30 seconds, bounded by offer
expiry (64 responses per process, up to 256 KiB each). The key includes the
session, caller IP, criteria, supplier configuration and markup. A manual
refresh starts a new search. Private offer references stay in Redis and the
fare review checks their validity again.

Calendar dates for a single property share a separate 30-second in-process
catalogue lookup, scoped by supplier, environment, destination and hotel.
The cache holds up to 64 successful matches of at most 64 KiB each. It stores
static property information only. Stay-specific rates, availability and
supplier references retain the usual search and review lifecycle.

## Flight and hotel enquiries

The public holiday planner serializes travel preferences into a shareable URL.
The API validates one or two stops, occupancy, dates and optional flight and
baggage preferences. Submitting through the signed-in customer account persists
an itinerary in `HolidayEnquiry`. Repeating the same submission returns the
existing record. The database enforces uniqueness by account and normalized plan
hash. Operators read pending enquiries through an admin-only endpoint. An atomic,
audited reply appears in the originating customer's account. Enquiries have no
financial or supplier side effects. The search and booking modules continue to
handle separately selected hotels and flights.

## TBO package resale

A whole package sourced in the TBO agency portal uses an immutable, agency-scoped offer attached to the traveller’s enquiry. Staff verify its net cost and terms. The API calculates the retail group total, records the owner’s acceptance and serializes supplier outcomes. Checkout opens only after complete supplier confirmation. The shared financial and outbox services bind collection and refund to the original package and merchant. The API exposes retail terms, a traveller-safe reference and authorized document downloads. Staff-only endpoints hold portal identifiers, net rates, settlement evidence and separately audited booking contact access. Issued PDFs have an account-scoped database owner, a size limit and a withdrawal state. [Package workflow](booking-flow.md#reselling-an-agency-quoted-tbo-package)
