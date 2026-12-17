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

All [11 documented Hotel operations](API_REFERENCE.md#endpoint-index) have
backend implementations. The gates below default to off. The 12 December 2026
changes were checked with local fixtures. No live TBO or Stripe calls were
made for those changes. The earlier staging observations do not certify agency
card settlement.

| Server gate | Operations | Purpose |
| ----------- | ---------- | ------- |
| `TBO_READS_ENABLED` | `CountryList`, `CityList`, `TBOHotelCodeList`, `HotelDetails` | Static destination, property and room content |
| `TBO_READS_ENABLED` | `hotelcodelist` | Optional CLI validation of the global code list |
| `TBO_READS_ENABLED` | `Search`, `PreBook` | Dated availability, rate and supplier payment checks |
| `TBO_READS_ENABLED` | `BookingDetail`, `BookingDetailsbasedondate` | Reservation verification and single-day recovery |
| `TBO_BOOKINGS_ENABLED` | `Book` | One dispatch after verified customer payment |
| `TBO_CANCELLATIONS_ENABLED` | `Cancel` | One dispatch after a reviewed and accepted penalty |

Availability and details remain behind `HotelSupplier`. The TBO catalogue
supplies normalized public destination and hotel suggestions. On 26 November 2026,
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

- Search verifies a selected hotel against the destination or searches the
  city's catalogue in batches of 100 codes with at most three concurrent requests.
  A single-hotel availability check also uses `Search` with that hotel's code.
  Only dated rates can proceed to PreBook. A valid no-availability reply yields
  an empty result.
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
- Recheck uses `PreBook` with the configured [supplier funding mode](#hotel-supplier-funding).
  Exactly one unit must match the cached token, hotel, ordered room combination
  and currency. PreBook requires explicit refundability and cancellation policies,
  rejecting a refundable rate with no policies. Unavailable or expired rates
  require a new selection.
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

The read client allows seven catalogue, availability and recheck operations,
rejects redirects and uses safe domain errors without supplier response text.
Bounded retries cover transient HTTP/network failures and body-level throttling
unless disabled for an individual read. The base URL must use HTTPS without
embedded credentials, a query string or fragment.
`TBO_SEARCH_TIMEOUT_MS` bounds the availability batch sequence; failure of any
batch rejects the complete search. Cache hits preserve original rate expiry and
account switching cannot reuse another account's references.

`Book`, `BookingDetail`, `BookingDetailsbasedondate` and `Cancel` use a separate
bounded, non-retrying transport behind `HotelSupplier`. Lookup uses the read gate
so stopping new sales does not disable reconciliation. Responses are limited to 2 MB
for booking operations and 32 MB for catalogue/search reads before JSON parsing.
A unique supplier lookup reference is persisted before dispatch. A Book receipt
must echo the client reference. Fulfillment verifies the confirmed itinerary and
settlement through BookingDetail. A lookup without a known confirmation needs
an echoed client/lookup identity or an exactly matched history record plus
independent detail. During confirmation the room's optional `Status` must be
`Not Cancelled` or `Confirmed` if present. Missing identity or ambiguous status
remains pending. Guest titles normalize to the documented Mr/Mrs/Ms enum.
The optional guest preference `Quiet room`, `High floor` or `Low floor` is saved
in the customer snapshot and sent as `Book.SpecialRequest` only when selected.
Checkout accepts no free text for this field. Fulfillment depends on the hotel.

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

Customer cancellation uses an administrator's verified penalty quote
(valid at most 15 minutes), followed by the customer's
exact acceptance. The PDF supplies no automatic penalty-quotation endpoint;
operators must verify charges with the supplier before submitting a quote.
Cancellation workers check local supplier configuration before claiming an
outbound cancellation, allowing the original accepted work to resume if the gate
is restored while its penalty is still valid. Unknown outcomes use lookup only.
Book uses its own single-attempt timeout, `TBO_BOOK_TIMEOUT_MS` (120 seconds by
default). Other operations use `TBO_TIMEOUT_MS` (30 seconds by default).

## Before enabling reads

For authorized vendor checks, configure the assigned HTTPS `TBO_BASE_URL`,
`TBO_USERNAME` and `TBO_PASSWORD` on the backend. The following commands contact
the assigned services. Each enables reads only in its own process, leaves `.env`
unchanged and prints no supplier tokens.

- `pnpm --filter @hotel/api tbo:verify` checks country, city, catalogue, details,
  availability and PreBook for a two-night stay 30 days ahead. The default
  AE/Dubai sample can be changed via `TBO_VERIFY_COUNTRY` and `TBO_VERIFY_CITY`.
  A configured card mode also checks issuer metadata during PreBook.
- `pnpm --filter @hotel/api tbo:verify --all-codes` runs **only** one bodyless
  `GET /hotelcodelist` against the catalogue base or primary URL. It accepts
  up to 32,000,000 decoded bytes, verifies unique positive safe integers in
  `HotelCodes[]` and validates `Status` when present. Success reports the stage,
  count and elapsed time. It never imports, publishes or deactivates hotels.

The Windows launcher can run the default check via `-EnableTboReads` before
enabling child-process reads and directory sync. See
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

## Hotel supplier funding

Hosted Stripe Checkout collects the retail price from the guest. The agency
pays TBO the supplier net. The server selects one `TBO_HOTEL_PAYMENT_MODE` for
PreBook and Book. Customer card details never populate TBO's `PaymentInfo`.

| Mode | Prerequisites and Book behavior |
| ---- | ------------------------------- |
| `Limit` (default) | TBO agency credit. Omits `PaymentInfo` and makes no Issuing requests. |
| `NewCard` | Existing agency Stripe Issuing virtual card with an individual holder and billing address. Sends number, CVC, expiry, holder, address, billing amount and currency. |
| `SavedCard` | Verify that the exact same agency virtual card is already saved with TBO before setting `TBO_SAVED_CARD_VERIFIED=true`. Sends only `CvvNumber`. TBO exposes no card ID comparison here. Reconfirm the match whenever the account or card changes. |

Both card modes require enabled reads, `TBO_SUPPLIER_ENVIRONMENT`, the approved
`TBO_ISSUING_CARD_ID` and a separate restricted `TBO_ISSUING_SECRET_KEY` for
the matching test or live environment. Confirm permission to read the required
Issuing fields, approved spending limits, secure card-data handling and TBO
eligibility before enabling either mode. The adapter does not issue cards.

1. PreBook must offer exactly one billing option in the supplier fare currency
   with the same positive net in exact minor units and zero convenience charges.
   The server checks the issuer's card identity, environment, currency, expiry,
   active virtual card and holder status without requesting the number or CVC.
   Unsupported FX, fees, ambiguous options or unavailable funding stop checkout.
2. The private quote binds the method, account and source fingerprints, currency,
   net and zero fee. Checkout checks the configured source. After verified
   payment the worker rechecks rate, terms and funding before the single dispatch.
   Only that Book attempt requests the needed sensitive fields from Issuing.
   Keep them out of storage, logs, browser responses and diagnostics.
3. If funding fails after customer payment but before Book is sent, the worker
   requests a customer refund. There is no automatic fallback to credit. A lost
   Book reply requires reconciliation. BookingDetail sends the original payment
   mode without card details, including during history fallback and cancellation
   recovery. Legacy bookings default to `Limit`.

See [Book fields](API_REFERENCE.md#book-and-identifiers) and the
[settlement adapter](tbo-hotel-settlement.ts) for the exact mappings.

## Before enabling booking operations

Run the full backend with `HOTEL_DATA_MODE=live`, verified `TBO_READS_ENABLED`
and durable `JOBS_ENABLED`. Hotel checkout requires `TBO_BOOKINGS_ENABLED`,
`PAYMENT_PROVIDER=stripe`, `card` in `STRIPE_PAYMENT_METHODS`, `STRIPE_SECRET_KEY`
and `STRIPE_WEBHOOK_SECRET`. Use `TBO_SUPPLIER_ENVIRONMENT=staging` with test
credentials or `production` with the approved live agency endpoint and live
credentials. The API validates the pairing at startup. The separate cancellation
gate requires reads and jobs as well. Storefront labels cannot enable operations.

- Verify PreBook policies, conditions, supplements and room mappings against
  account fixtures. Checkout requires explicit acceptance of displayed mandatory
  charges and conditions.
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
