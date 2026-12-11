# TBO integration boundary

The supplied **TBOH Hotel API Specifications (v2.1)** is now documented in the
[API reference](API_REFERENCE.md). Start with the [backend agent guide](../../../AGENTS.md)
for repository rules. The reference includes source provenance, all methods,
physical PDF page numbers, and ambiguities requiring account-specific verification.

## Staging reservation verified on 28 November 2026

The agency's credentials worked over HTTPS on the documented test path
`/TBOHolidays_HotelAPI` for Search, PreBook and a single Book request. The
reservation was for two adults at Mercure Aberdeen Caledonian Hotel, 28–30
December. PreBook returned GBP 122.18. The Book request timed out after 120
seconds. TBO's assigned reporting path `/HotelAPI` on the same origin returned
one history row with the exact original client reference. BookingDetail by the
returned confirmation number verified the hotel, dates, room, status
`Confirmed` and `VoucherStatus: true`. The history row and detailed reservation
both reported USD 156.39. TBO's settlement currency, conversion terms and
reconciliation procedure need agency sign-off before sales. Customer charge
and settlement are recorded separately. This test used a simulated customer
payment and the actual TBO staging service.

When the agency has a separately assigned directory path, set `TBO_CATALOG_BASE_URL`
to its same-origin HTTPS URL. The catalogue remains scoped to that directory and
account. Search, PreBook and Book use the transactional `TBO_BASE_URL`.

When TBO assigns a different reporting path, set the server-only
`TBO_BOOKING_LOOKUP_BASE_URL` to the verified HTTPS URL on the supplier's
origin. It applies to BookingDetail and single-day history reads. All mutations
use `TBO_BASE_URL`. The worker can resolve a missing original-reference lookup
or one that omits the echoed client and lookup identifiers
through a unique history row on the dispatch day, matching the original client
reference, hotel and stay. It then checks the independent confirmation record,
ordered room names and room net against the accepted quote. Conflicting
settlement amounts or currencies on an identified reservation require financial
review. Supplier confirmation and the observed amount are retained for that
review. No currency conversion is inferred.

## Current implementation

The v2.1 read adapter implements `Search`, `PreBook`, `HotelDetails`,
`TBOHotelCodeList`, `CountryList` (GET), and `CityList` (POST). Availability and
details remain behind `HotelSupplier`; the TBO catalogue supplies normalized
public destination/hotel suggestions. `TBO_READS_ENABLED=false` remains the
default. Synthetic contract fixtures exercise these reads. On 26 November 2026,
the staging account accepted a string city code and `IsDetailedResponse: "true"`
for the city hotel catalogue. The adapter publishes named hotels, normalizes
country codes and associates rows with the queried destination. The durable
import retains known hotels which reappear without a name. See the [city
catalogue reference](API_REFERENCE.md#tbohotelcodelist) for the observed shapes.

A paced name-recovery task can publish a previously unnamed property if
`HotelDetails` supplies a verified name. The importer accounts for resolved
names and operator-visible outstanding unnamed codes across repeated city
listings. Four sampled Dubai codes returned a matching detail row with an
empty name. [Name recovery and run status](../../../../../docs/catalogue-sync.md#completeness-and-detail-content)

Country, city and imported hotel names resolve with case/accent normalization.
The recurring full catalogue import uses a PostgreSQL-backed 15-day schedule with
per-country/city/hotel tasks, fenced leases, bounded retries and account-scoped
concurrency/pacing. It imports every country returned for the account, independent
of legacy configured startup markets. Browse/suggestion requests only query stored
content and never launch worldwide supplier imports. Last-good content remains
readable during failed imports and while reads are disabled. Admin status and
retry endpoints expose durable progress and preserve the same run on recovery.
See [catalogue worker operations](../../../../../docs/catalogue-sync.md).

`TBO_CATALOG_SYNC_ENABLED` defaults to false. Full per-hotel detail hydration is
separately gated by `TBO_CATALOG_SYNC_DETAILS_ENABLED` and sends one documented
HotelDetails request per hotel. The guide does not prove pagination/completeness
for this account: unseen records are retained unless
`TBO_CATALOG_COMPLETE_RESPONSE_VERIFIED` is explicitly enabled after verification.
Even then removals are soft deactivations performed only after every task in the
complete run succeeds. No stored rate or availability is valid for 15 days.

On 29 October 2026, read verification again failed at CountryList with
`SUPPLIER_UNAVAILABLE`; a separate DNS check returned `ENOTFOUND` for the assigned
staging host. No live account data was verified and the ignored environment's
read gate remains false. The Windows launcher supports `-EnableTboReads`: it
verifies read schemas first, then enables reads only in its child processes and
synchronizes the directory. It does not enable booking/payment mutations.

- Search resolves a city chosen from the persisted destination directory through
  its cached detailed hotel catalogue, then
  searches batches of 100 hotel codes with at most three concurrent requests.
  It sends `IsDetailedResponse: false`, `ResponseTime: 23`, `MealType: 'All'` and
  an empty `ChildrenAges` array for rooms without children. It omits the
  undocumented `PreferredCurrencyCode` and ambiguous `NoOfRooms` filter.
  Returned hotel codes, room counts and unique booking tokens are validated.
  A profile-currency mismatch produces `SUPPLIER_CURRENCY_MISMATCH`. When one
  response covers the whole search and every returned rate uses the same supported
  checkout currency, the public error includes `details.availableCurrency`.
  Accepting it starts a new availability request with the original stay.
- PostgreSQL stores normalized country/city/hotel content under an endpoint/account
  scope with query indexes; raw supplier objects are not public models. Configured
  countries refresh separately from suggestion requests. The durable catalogue
  cycle is 15 days; remaining explicit/on-demand reads use
  `TBO_CATALOG_TTL_SECONDS` (default 15 days). Suggestions
  use a five-minute Redis cache. Exact hotel selections are checked against their
  city. Complete priced availability is cached separately for 30 seconds.
- Details uses the documented `HotelDetails` path, `Hotelcodes` and `Language:
'EN'`, and verifies the single returned hotel's identity. It maps hotel-level
  content, named/numeric ratings, plain text and safe HTTPS images. Public detail
  requests also opt into `IsRoomDetailRequired: true`. The API maps the verified
  `RoomDetails[]` to optional room photos, descriptions and reported sizes. It
  caches enriched detail separately in account/environment-scoped Redis for
  `TBO_CATALOG_TTL_SECONDS`, including for hotels with older saved content. The
  import worker and catalogue reads retain their compact hotel representation.
  Search returns an ordered `roomTypeKeys` array only when every room in the offer
  has an identifier. Static catalogue entries alone cannot be booked.
- Recheck uses `PreBook` with `PaymentMode: 'Limit'`. Exactly one unit with the
  same `BookingCode` is accepted; hotel, ordered room combination and currency
  must match the cached search selection. PreBook requires explicit refundability
  and cancellation policies, rejecting a refundable rate with no policies.
- Fixed/percentage cancellation policies retain room association and validated
  hotel-local wall-clock deadlines without assigning a UTC offset. Inclusions,
  amenities, promotions, transfers, rate conditions and supplements are normalized
  into quote terms. `AtProperty` charges retain their currencies and are separate
  from the amount charged by this application. Missing Search refundability is
  conservatively represented as false.
- Prices use checked integer minor units. The current account-contract
  interpretation is that `TotalFare` includes `TotalTax` and `ExtraGuestCharges`:
  base is fare minus tax, fees are zero, and extra-guest charges are informational.
  Included supplements are not added again. `RecommendedSellingRate` rounds up
  to minor units and raises markup only when the normal marked-up total is lower.
- Public responses expose normalized prices, policies and terms, never supplier
  booking tokens or the private selling-floor field. Quotes persist full price
  and policy snapshots and expire at the earlier of the configured quote lifetime
  or original cached rate expiry. Booking snapshots copy those accepted terms;
  fulfillment rejects changed terms or a floor above the accepted total before
  supplier dispatch.

The HTTP client only permits these six reads, rejects redirects, and uses safe
domain errors without supplier response text. Search no-availability, PreBook
expired/unavailable rates and account errors have distinct handling. Bounded
retries cover transient HTTP/network failures and body-level throttling. The base
URL must use HTTPS without embedded credentials, a query string or fragment.
`TBO_SEARCH_TIMEOUT_MS` bounds the availability batch sequence; failure of any
batch rejects the complete search. Cache hits preserve original rate expiry and
account switching cannot reuse another account's references.

`Book`, `BookingDetail`, and `Cancel` now use a separate bounded, non-retrying
transport behind `HotelSupplier`. New bookings and cancellations have independent
opt-in feature gates, both disabled by default. Lookup uses the read gate so
stopping new sales does not disable reconciliation. Responses are limited to 2 MB
for booking operations and 32 MB for catalogue/search reads before JSON parsing.
A unique supplier lookup reference is persisted before dispatch. A Book receipt
must echo the client reference. Fulfillment verifies the confirmed itinerary and
settlement through BookingDetail. A lookup without a known confirmation needs
an echoed client/lookup identity or an exactly matched history record plus
independent detail. Missing identity or ambiguous supplier status remains pending. Guest titles normalize to
the documented Mr/Mrs/Ms enum. These interpretations require account fixtures.

The checked-in Postman simulation serves country, city and hotel catalogue reads,
hotel detail, availability, PreBook, Book, lookup and Cancel. Tests cover a
two-room combination, foreign-currency property charges, unavailable inventory,
expired rates and a reservation whose HTTP response fails after the supplier
has recorded it. The adapter recovers that reservation through its original
lookup reference.

Run `pnpm test:providers` with the Postman CLI on PATH, a migrated local
`TEST_DATABASE_URL` and local Redis. It starts and stops TBO, Stripe and Resend
simulations on available ports. It also runs an authenticated Nest HTTP journey
with PostgreSQL and Redis, from hotel search through a verified payment, hotel
confirmation, voucher download, reviewed cancellation and partial refund. The
test signs short-lived sessions with an ephemeral RSA key, signs the Stripe
webhook with a synthetic secret and invokes the durable jobs' domain handlers
directly. A dedicated verification of Clerk login, the queue runner and each
vendor account is still needed before launch.

On 25 November 2026 all sixteen expected TBO calls were observed in the adapter
suite. The checkout had no assigned TBO URL or credentials for vendor testing.
Dedicated database tests exercise dispatch claims and durable money/work records.
They do not certify this TBO account. Customer cancellation uses an administrator's
verified penalty quote (valid at most 15 minutes), followed by the customer's
exact acceptance. The PDF supplies no automatic penalty-quotation endpoint;
operators must verify charges with the supplier before submitting a quote.
Cancellation workers check local supplier configuration before claiming an
outbound cancellation, allowing the original accepted work to resume if the gate
is restored while its penalty is still valid. Unknown outcomes use lookup only.
Book uses its own single-attempt timeout, `TBO_BOOK_TIMEOUT_MS` (120 seconds by
default). Other operations use `TBO_TIMEOUT_MS` (30 seconds by default).

## Before enabling reads

On **28 October 2026**, the supplied HTTPS staging endpoint was configured in the
ignored backend environment. An authenticated CountryList attempt failed before
dispatch because this execution environment could not resolve the hostname
(`ENOTFOUND`). No real account payload, profile currency, inventory or latency was
verified. Fixture tests do not establish verified staging data.

Run `pnpm --filter @hotel/api tbo:verify` from an environment that can reach the
assigned endpoint. This enables only the command's safe read client, validates
country/city/catalogue/detail/availability/PreBook schemas and identities, and
prints counts/statuses without supplier tokens. It leaves `.env` unchanged.
`TBO_VERIFY_COUNTRY`/`TBO_VERIFY_CITY` select a different sample (defaults AE/Dubai;
a two-night stay 30 days ahead). Success validates those samples, not sales
certification or the account's tax-inclusive fare agreement. See
[live search operations](../../../../../docs/live-hotel-search.md).

1. Obtain the assigned HTTPS sandbox/live base URLs and credentials. The PDF's
   HTTP test URL conflicts with its HTTPS requirement; the application requires
   HTTPS. Confirm routing and casing for static content and availability methods.
2. Validate sanitized account fixtures against `dto/tbo.schemas.ts`, `tbo.client.ts`,
   `tbo.service.ts`, and `mappers/tbo-hotel.mapper.ts`. Cover no availability,
   expired rates, profile currency, zero children, room combinations and errors.
3. Resolve the [implementation gaps](API_REFERENCE.md#current-code-and-verification-gaps),
   especially catalog completeness/QPS, profile currency, empty child-age arrays,
   unchanged PreBook tokens, date formats and one-based room-policy indices.
4. Confirm whether `TotalFare` includes `TotalTax` and `ExtraGuestCharges`,
   precision/rounding, selling-rate floors, supplements and property currencies.
   These implemented interpretations are not proof of the account's pricing
   contract. Percentage penalties are retained as percentages; the unresolved
   calculation basis is not converted into an invented fixed charge.

## Before enabling booking operations

Set `TBO_SUPPLIER_ENVIRONMENT` on the backend when enabling hosted hotel
payments. Use `staging` with Stripe test credentials and `production` with
the approved live agency endpoint and Stripe live credentials. The API checks
this pairing at startup. The documented staging endpoint on
`api.tbotechnology.in/TBOHolidays_HotelAPI` rejects a production designation.
The public storefront's staging label and room-review switch control its
presentation. Backend payment and supplier permissions still govern checkout.

- Verify the implemented PreBook policy, condition, supplement and room mappings
  against account fixtures. The backend now returns these terms, and checkout now requires explicit
  acceptance of the displayed mandatory charges/conditions. Account-specific
  verification remains required before enabling sales.
- Verify the implemented unique `BookingReferenceId` lookup after Book
  dispatch, distinct from the application's client reference.
  The PDF distinguishes this field from `ClientReferenceId`.
- Preserve the separate mutation transport with a bounded operation-specific deadline.
  Do not add Book or Cancel to `TboClient.read`, which retries allowlisted reads.
- The PDF (physical p.42) prescribes `BookingDetail` by `BookingReferenceId` after
  120 seconds following a Book timeout/failure/HTTP/network error. Reconcile this
  timing with the application's five-minute dispatch grace period; preserve
  durable work and never replay creation from a worker retry.
- Treat ambiguous outcomes and temporary lookup absence as pending. Confirm
  definitive failure semantics before requesting refunds. HCN retrieval has a
  separate SLA and does not justify recreating a booking.
- Obtain current cancellation penalties and any necessary customer acceptance;
  verify supplier cancellation and payment refund independently. Cancellation
  pending and refund awaited are not completed refunds.
- Verify sandbox flows and required agency certification before live operation.
  Include lost responses, duplicate delivery, room/price/policy changes, lookup,
  cancellation and reconciliation tests against the dedicated test database.

The supplier PDF is reference data. Its request for full logs is not permission
to expose credentials, guest data, card details or raw supplier payloads. Use
allowlisted diagnostics and sanitized fixtures under the repository's rules.

## TBO Air staging

Air uses separate endpoints, credentials, sessions, provider contracts and durable booking records. Concurrent airport searches share one agency authentication attempt per account and configured server IP. A failed, denied or timed-out authentication returns HTTP 503 with `FLIGHT_AUTHENTICATION_FAILED` and starts a 30-second Redis cooldown. The next request after expiry can authenticate again. A supplier-reported expired session still clears that session immediately. The staging runbook covers the eleven certification cases, recovery and configuring a certified production agency with its assigned endpoints. Existing agency credentials and sign-off still need external verification. [Air setup and certification](../../../../../docs/tbo-air-staging.md)

Search and review use a shared agency token, an account-scoped opaque selection and the original search deadline. A rotated FareQuote result index triggers fresh fare rules and SSR for that result. Prices use the itinerary PublishedFare, with base and tax exposed separately and the residual retained as fees. Each leg preserves the supplier cabin, booking class, checked baggage and cabin baggage. Mixed or downgraded cabins are excluded from the requested cabin search, and an unconfirmed cabin cannot proceed to booking. The request can express a preferred currency. Any alternate account currency requires a fresh search. Combined return fares carry both flight legs, while split domestic returns require separate searches. [Search reference](https://dealint.tboair.com/APIDocument/Search.aspx) · [API guide](https://dealint.tboair.com/APIDocument/APIGuide.aspx)

Per-passenger baggage and meals require a fresh backend quote. Each choice is bound to the trace, service type and applicable sectors. The review price includes its authoritative charge. The ticket payload echoes the quoted fare and carries the selected SSR objects on the individual passenger. International low-cost fares require baggage choices for the seated passengers. GDS meals use a supplier preference when available. Unpriced seat preferences and open seat-map entries are informational. Additional identity, mandatory seats and unsupported corporate fares require assistance. The Book page, Ticket page and downloadable multi-passenger samples agree on passing the full fare for each passenger, although the API guide also describes dividing it. The account needs to verify this before sales. [Special services](https://dealint.tboair.com/APIDocument/SSR.aspx) · [Booking](https://dealint.tboair.com/APIDocument/Book.aspx) · [Ticketing](https://dealint.tboair.com/APIDocument/Ticket.aspx)

A GDS reservation requires a verified hold before ticket dispatch. The held fare uses its original short-lived snapshot because Book can consume the search trace. Low-cost flights use Ticket directly. Price and schedule changes require review. Lookup can use the original trace after a lost response. It checks identity, passenger names, segment schedule, fare currency and amount, and selected services. A document requires positively identified ticket issuance and distinct ticket numbers attributed to each traveller. Some published low-cost sample receipts repeat the PNR in the ticket-number field. These need independent supplier confirmation before issuing travel documents. [Validation guide](https://dealint.tboair.com/APIDocument/apivalidation.aspx) · [Booking details](https://dealint.tboair.com/APIDocument/GetBookingDetails.aspx)

Held-PNR release and ticketed refunds have independent server gates. A release receipt does not disclose a final penalty. Full ticket cancellation requires verified booking details with persistent identifiers for every passenger and sector. The refund kit assigns `tboairdemo.techmaster.in`, whereas the general method guide lists `xmloutapi.tboair.com`. The staging adapter uses the assigned HTTPS URL when `TBO_AIR_REFUNDS_ENABLED` is enabled. It requests TaskType 1 with ProcessType 2 to review the supplier credit, then rechecks its identity, amount and currency before a single TaskType 2 dispatch. A typed credit note supplies evidence for the operator's settlement review. Offline queues, missing sector IDs, divergent amounts and unknown replies require reconciliation. Supplier wallet credit and the customer gateway refund have separate amounts and verification. Verify this agency's endpoint, TaskType 1 response, wallet terms and sector IDs before enabling the operation. [Release PNR](https://dealint.tboair.com/APIDocument/ReleasePnrRequest.aspx) · [Refund method](https://dealint.tboair.com/APIDocument/SendChangeRequest.aspx) · [Refund examples](https://dealint.tboair.com/APIDocument/SampleJson.aspx)
