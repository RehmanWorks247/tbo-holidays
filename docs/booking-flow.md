# Booking flow and recovery

Payment and hotel confirmation are separate outcomes. A browser return from a
payment page never proves that money arrived or that the hotel accepted a stay.
The API supplies every authoritative state; the frontend displays that state.
Live operation remains gated until supplier, merchant and email accounts have
been configured and verified beyond synthetic repository tests.

## Customer journey and transaction boundaries

1. Browse the hotel catalogue with or without dates. Choose a destination or
   hotel, dates, rooms, children’s ages and currency. The app uses the visitor’s
   estimated country to request rates automatically. Travellers can use
   **Rates for…** to correct the lead guest’s passport country. A correction
   applies until a reload or identity change. The quote retains the country used
   for pricing during checkout.
2. `GET /hotels/search` validates the stay, requests live availability and calculates
   backend totals. Redis stores private supplier references behind opaque public
   rate IDs with a 15-minute expiry. Live result caching is only 30 seconds.
3. A signed-out customer selecting a room is sent through Clerk and returns to the
   same checkout URL. `POST /hotels/recheck` accepts only `rateId`, calls PreBook,
   verifies identity/currency/rooms and creates a user-owned immutable `PriceQuote`.
   Expiry is the earlier of the configured quote lifetime and original rate expiry.
4. In **Extras**, the customer sees the fresh total, room/meal conditions, cancellation schedule,
   property-local deadlines and mandatory property-payable supplements. Acceptance
   is explicit; expired quotes require another check. `POST /bookings` supplies
   only `quoteId` and a UUID idempotency key. One transaction verifies ownership
   and expiry, atomically consumes the quote, creates room/price/term snapshots and
   records an audit event. No supplier booking is created at this point.
5. In **Passengers**, each booked room lists its adults and children. The lead
   passenger supplies the booking email and contact number. `PATCH /bookings/:id/guests` validates exact quoted occupancy, child ages and one
   adult lead guest, then stores contacts and guests. The optional room preference
   is one of Quiet room, High floor or Low floor. It is shown at payment review
   and in the trip, and sent to TBO as a request without a guarantee. Guest edits stop once a payment
   reservation exists. **Use my saved details** fills the lead guest’s name and
   optional contact phone from the signed-in traveller’s profile. The traveller
   reviews the entries and supplies the contact email before submitting.
   Customer profile/favorite data never determines a price.
6. `GET /payments/methods/:bookingId` checks ownership and provider/fulfillment
   readiness. In **Payment**, the customer reviews the contact details and total,
   and can amend passengers before starting payment. The summary shows the server-calculated
   per-person average. Low deposit, standard deposit and PayPal are unavailable.
   Pay in full opens Stripe Checkout for card and billing address entry. `POST /payments/checkout`
   reserves one payment and durable reconciliation work in a transaction before
   calling the provider with the stored amount/currency and stable payment key.
   An expired room quote with no payment attempt links back to the same hotel's
   rooms, dates and occupancy. Once a payment exists, guest editing closes.
   During quote validity the original browser can resume its existing checkout.
   Customers on another device or awaiting a payment outcome can follow the
   original booking in My trips.
7. Stripe Checkout returns to `/booking/:id`. The frontend polls pending
   states. Original-body signed webhooks or authoritative provider lookup determine
   success. Event persistence, validated payment/booking updates and fulfillment
   plus receipt-email outbox work commit together. Duplicate or out-of-order events
   cannot create another charge or regress a recorded success.
8. Fulfillment durably claims the paid booking. It requires a new supplier recheck,
   matching rooms/currency/supplier costs, the entire accepted policy/term snapshot
   and a selling floor no higher than the accepted total. Fulfillment is bounded
   by `MAX_PAYMENT_FULFILLMENT_SECONDS` from intent creation (default one hour).
   This accommodates hosted payment time; it is not an inventory or price hold.
   A failed/expired/changed recheck before dispatch enters the refund path.
9. Before the sole supplier Book call, the worker persists its dispatch timestamp
   and the original lookup-capable booking reference. A definitive confirmation
   stores safe confirmation references and schedules a confirmation email in one
   transaction. A pending/ambiguous result enters reconciliation; it is never
   resolved by blindly submitting another Book request.
10. Trips expose current/upcoming/past/cancelled views with server pagination.
    Details show accepted conditions, contacts, status history, original payments,
    actual refunds and available receipt/voucher downloads. A voucher requires a
    confirmed hotel booking; a receipt requires verified payment. Customers can
    open Travel help from the trip or email the configured support address with
    the booking reference.

### How TBO gets paid

The traveller uses Stripe Checkout for the retail amount. The server selects
one agency mode for the supplier fare. `Limit` uses agency credit by default.
`SavedCard` and `NewCard` use a separately approved agency virtual card. The
quote binds the supplier account, source fingerprint, currency and amount.
Checkout and fulfilment reject a changed source. Existing reservations keep
their original mode for lookup even if the payment configuration changes.

The worker requests sensitive agency card fields only when it holds the sole
dispatch claim. A definite issuer failure before sending Book queues a refund.
Once Book could have been sent, a timeout can only trigger reconciliation.
See [funding prerequisites and recovery](payment-api.md#hotel-checkout-and-agency-settlement).

TBO Book receipts are verified through BookingDetail before the application
releases a travel voucher. Recovery after a lost response uses the original
stored references. If a lookup omits its identity echoes, the backend can
correlate one agency-history row for the dispatch date with the exact client
reference and stay, then independently read that confirmation. A mismatched
or ambiguous itinerary stays pending.

If TBO confirms the hotel but reports a different net fare or currency, the
traveller sees the supplier confirmation, the accepted customer price and a
separate billing review. The operator can compare both supplier amounts in
the admin dashboard. The app keeps the original price, withholds the travel
voucher and records the discrepancy without charging or refunding a difference.
A post-dispatch cancellation reported without an agreed penalty also requires
review before any refund. Staging quotes record their environment; test
documents are labelled and financial operations check the supplier environment.

TBO quotes store the configured supplier environment with the quote snapshot.
The owned trip, voucher and receipt retain a staging label for test bookings
even if the service later uses a production account. For an older TBO quote
without an environment stamp, an active staging deployment also labels its
documents as test documents. Checkout, payment replay, supplier fulfillment
and cancellation verify that the active account mode matches the quote. An
older unstamped TBO quote can continue in staging. Production sales require
a quote stamped for production.

When TBO confirms the original booking but its settlement total or currency
requires review, the customer sees the supplier confirmation reference and
their accepted retail total on the trip. The API holds the voucher during the
billing review. The customer response keeps supplier settlement costs private.

For products that offer Klarna, funding is a provider-managed installment option. The merchant workflow
waits for full verified payment and does not collect installments, underwrite a
loan or invent the customer's repayment schedule. Merchant eligibility, fees,
refund behavior and delayed payment scenarios must be tested with the provider.

## States and unknown outcomes

```mermaid
stateDiagram-v2
  [*] --> BOOKING_PENDING: intent created
  BOOKING_PENDING --> BOOKING_PROCESSING: verified payment and worker claim
  BOOKING_PROCESSING --> BOOKING_CONFIRMED: definitive supplier confirmation
  BOOKING_PROCESSING --> BOOKING_FAILED: definite pre-dispatch failure
  BOOKING_PROCESSING --> RECONCILIATION_REQUIRED: pending or unknown
  RECONCILIATION_REQUIRED --> BOOKING_CONFIRMED: original reference confirms
  RECONCILIATION_REQUIRED --> BOOKING_FAILED: definitive rejection
  BOOKING_CONFIRMED --> BOOKING_CANCELLED: supplier confirms accepted cancellation
```

Payment states remain `PAYMENT_PENDING`, `PAYMENT_SUCCEEDED`, `PAYMENT_FAILED`,
`REFUND_PENDING` and `REFUNDED`. A late valid success may advance a failed payment;
a later failure cannot undo success. `REFUNDED` means the requested refund was
issued, which can be partial after cancellation. Original payment totals remain
immutable; refund rows and `refundedAmount` disclose actual returned money.

A supplier timeout does not establish failure. The initial status-check event
allows 15 minutes for bounded pre-dispatch work. Once dispatch is recorded, a
five-minute grace period precedes lookup. The transport's mutation timeout is
shorter than this grace. Conditional updates prevent a stale worker from
sending a Book call after a recovery path has already moved the booking forward.

After dispatch, lookup uses the original reference. Missing or non-final supplier
results remain pending. The code deliberately does not infer definitive rejection
from undocumented status text. Account-specific failure/lookup semantics must be
certified, and unresolved outcomes require operator investigation. Never delete a
payment reservation, replace its idempotency key or rebook to resolve uncertainty.

## Cancellation and refunds

The first owned `POST /bookings/:id/cancel` with `{}` records a cancellation
request. It does not mark the hotel cancelled. The supplied account specification
has no verified automatic penalty-quote endpoint, so operations obtains the current
supplier charge and records its reference through
`POST /admin/bookings/:id/cancellation-quote`. The charge must use the booking
currency, cannot exceed its total and expires within 15 minutes. The admin UI
creates a ten-minute quote after explicit operator verification.

The customer reviews the exact penalty/refund and explicitly accepts it with
`{acceptedPenaltyAmount}`. A transaction serializes acceptance against quote
updates, rechecks expiry/amount, sets processing and persists cancellation work.
The frontend binds its checkbox to the displayed amount and expiry. An expired
quote needs re-verification; no refund is guessed from a percentage policy.

The worker verifies local cancellation capability before claiming the cancellation
for its one supplier dispatch. Disabled supplier configuration leaves the accepted
work eligible for retry while the penalty quote is valid. A repeated
worker reconciles the original booking instead of issuing another Cancel call.
Only supplier-confirmed cancellation advances the booking and schedules the
computed refund plus cancellation email. Supplier ambiguity remains pending.
Refund processing separately verifies the original payment, uses a persisted
stable refund key, and reconciles unknown outcomes before any retry.

## Idempotency and durable work

| Operation              | Protection                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| Booking intent         | Unique user/idempotency key and request hash; atomic single quote consumption            |
| Guest edits / checkout | Conditional booking version/status; immutable guest snapshot after reservation           |
| Payment reservation    | One payment per booking; stable original provider key                                    |
| Payment webhook        | Signed raw body, event uniqueness/hash and authoritative identity/amount/currency checks |
| Supplier Book          | Conditional paid claim, persisted dispatch timestamp and original lookup reference       |
| Cancellation           | Owned request, serialized penalty acceptance, single dispatch marker, lookup on retry    |
| Refund                 | Durable refund row/key, original charge verification and outcome lookup                  |
| Queue delivery         | Outbox committed with domain state; unique dedupe key and stable BullMQ ID               |
| Email                  | Durable exact payload, stable dedupe key, lease and provider message identity            |

PostgreSQL is the work record; Redis/BullMQ is the delivery mechanism. Financial
workers start only with `JOBS_ENABLED=true`. The publisher polls every five seconds.
Failures retain safe error codes and exponential retry; after eight failures the
row remains for investigation. Admin retry re-enables the existing operation
without removing its domain dispatch fences. Catalogue imports have a separate
PostgreSQL schedule/lease system and separate feature gate.

## Booking changes and assistance

Travellers can send a change or assistance request from an individual hotel, flight or confirmed package booking. Each request stays with that reservation. The API verifies
ownership for both submission and retrieval. Sending the same category and
message again returns the original request and any existing reply.

The admin dashboard lists unanswered requests oldest first, with the product
and booking reference. A staff reply is recorded once with an audit entry.
Travellers see the reply under **Changes and assistance** on their booking.
The reply and its email job are saved together. The worker sends the booking
contact a sign-in link. The message omits the request, staff reply and passenger
details. Repeated replies reuse the original delivery. Staging messages are
labelled, and a booking awaiting contact details keeps its email pending for
worker or operator retry. The reply is immediately available in the account.
Staff must arrange supplier changes separately and confirm any costs with the
traveller. The existing cancellation and penalty-acceptance journey handles refunds.

## Transactional email

Payment receipt, hotel confirmation, cancellation and completed-refund messages
are separate notifications. Confirmation includes room names, accepted conditions,
property charges and confirmation reference. Multi-room combinations use each
room’s accepted name and property charges use the minor-unit scale of their own
currency in checkout, receipts and vouchers. HTML interpolations are escaped.
Resend requires a verified sender and credentials; its signed Svix delivery events
update delivered/delayed/bounced/complained status.

An accepted send is not proven delivery. Identical payloads may retry only within
the provider's idempotency retention window; this implementation stops ambiguous
resends after 23 hours for review. Operator workflows must monitor failed delivery
as well as exhausted outbox work. Notification failure does not undo a real booking
or payment.

### Resend setup and email preferences

Apply the migrations with `pnpm db:deploy`. Set `JOBS_ENABLED=true`, `EMAIL_PROVIDER=resend`, a sending-only `RESEND_API_KEY` and `EMAIL_FROM` in the private API environment. Account notifications use `CLERK_SECRET_KEY` to look up a verified primary address. Clerk continues to handle sign-in and recovery codes.

* **Local testing without a domain.** Use `EMAIL_FROM=onboarding@resend.dev` in development. Resend receives only a generic event name and test text addressed to its [delivery simulator](https://resend.com/docs/dashboard/emails/send-test-emails). This consumes sending quota. The database records accepted checks as `simulated`. They never establish traveller delivery and are never replayed to customers. The admin dashboard shows test mode.
* **Customer delivery.** Verify the sender’s domain in Resend, use a domain-scoped sending key and a plain sender address, and set the HTTPS storefront `WEB_ORIGIN`. Register `POST /api/v1/notifications/webhooks/resend` on the public API with the Resend signing secret in `RESEND_WEBHOOK_SECRET`. Subscribe to sent, delivered, delivery_delayed, bounced, complained, failed and suppressed email events. Production rejects the test sender. Use separate staging and production databases. Confirm signed delivery and bounce handling with controlled recipients before accepting bookings.
* **Account → Email preferences.** Trip and package expiry reminders start enabled. Deals and unfinished checkout emails start off and require separate opt-ins. Each subscription is tied to the verified address. Changing the primary address requires fresh consent. The marketing footer and one-click POST at `/unsubscribe` stop both promotional categories without a login. GET only displays a confirmation. Exclude query strings from proxy and access logs. Only transactional messages continue after all preferences are disabled.
* **Admin → Email a holiday deal.** Review the subject, description, collection and local expiry before queueing. Each campaign ID captures the opted-in audience once, staggering eligibility by one second per recipient. The worker checks expiry and consent again. Campaign links use the selected storefront collection. Staff must verify claims before sending. The queued count includes work that may expire or be suppressed.

| Event | Timing and checks |
| --- | --- |
| Holiday enquiry and team reply | The submission and first reply each queue an account link. An answered enquiry skips a delayed acknowledgement. |
| Failed hosted payment | Wait five minutes for a late success. Skip unverified, reconciling or superseded outcomes and failures older than a day. |
| Hotel or air cancellation quote | Link to the current charge for acceptance while the quote is valid. Ignore replaced, accepted or expired quotes. |
| Hotel, ticketed flight or confirmed package | Schedule two days before the travel date at midnight UTC. Skip short-notice bookings, cancellations, package refunds and past dates. |
| Package quote expiry | Six hours before expiry, only for an open offer. Reminders need at least one hour between creation and delivery. |
| Abandoned checkout | A minute scan selects the latest signed-in room or supported flight quote after one hour of inactivity and within 24 hours. Skip newer quotes, subsequent enquiries, active or paid bookings and payment attempts. Limit follow-ups to once in seven days. Return to a fresh search without reserving inventory or recycling a quote. |

Delivery workers suppress future messages to addresses with a recorded bounce, complaint or suppression. Review delivery issues in Admin. Never retry a message just because a recipient reports a missing email. Check the stored provider result and delivery status first.

## Verification before sales

Run repository lint/types/unit/build checks and dedicated PostgreSQL integration
tests. Then exercise actual sandbox end-to-end scenarios: authentication returns,
multiple accounts, simultaneous intent/checkout, repeated/out-of-order webhooks,
late payment, failed financing, unavailable or changed rooms/terms, supplier lost
responses/crashes, cancellation expiry/acceptance, partial refunds, email bounces
and unknown effects. Verify supplier references, finality semantics, payment method
eligibility and operational response procedures before enabling production gates.

## Flight and hotel price review

The public `POST /holidays/estimate` accepts a hotel rate UUID and a flight offer UUID from current searches. It reads the two cached retail prices for the same supplier environment, gateway, stay and party. The response gives the group total and rounded per-traveller average in minor units, the currency and the earlier reference expiry. It creates no quotes or reservations. Separately payable property charges are disclosed at price review.

On a holiday deal, choose a dated room and a return itinerary, then select the combined price review. Sign-in returns the traveller to the selection. The authenticated `POST /holidays/review` accepts only the public rate and offer UUIDs. The hotel and Air services independently recheck them and create their existing customer-owned quotes. The review verifies the hotel's arrival gateway, airline age bands, local arrival and return dates and identical currencies. The earlier quote expiry applies to the combined total. Mandatory charges payable locally retain their own amounts and currencies. Review reserves neither component and starts no payment.

A traveller can request the reviewed holiday through their account, carrying the selected room, board and return flights. An overnight outbound flight can have a first hotel check-in date distinct from the departure day. Staff reply in the same enquiry. Hotel and flight purchases remain separately owned and separately payable.

## Flight and hotel planning

The homepage and `/holidays` share the Flights + Hotel search. Its fields are
destination or hotel, departure airports, departure date, length of stay and rooms.
The default is any London airport, any date, seven nights and one room for two adults.
The results URL stores the search. For example, `rooms=2-5,1` represents two
adults and a five-year-old in the first room and one adult in the second.

Open dates and whole months can browse the live hotel catalogue. For a specific
destination and stay, the results show hotel prices automatically. A selected
hotel without rates still links to other dates and flights. **View deal** opens
the package detail page, which automatically searches for return
flights for the selected party and stay length. The hotel determines the destination
airport. Regional departures expand into their member airports, including all six
London airports for `LON`. For any date, the suggested departure is 30 days ahead.
For a whole month, it is the first day of the month or today, whichever is later.
Travellers can change the suggestion. When the hotel has no reliable airport match,
the traveller can continue with the hotel only. Alternative flights appear when the supplier returns fares. Hotel search results have one View deal action and do not start flight searches.

**Alternative flights** shows ten return itineraries per page, with local times,
next-day arrivals, airports, carriers, flight numbers and fare terms. The selected
itinerary sets the baseline for fare differences. The price switch changes the
calendar and flight differences together when the API supplies per-person amounts.
The party total remains visible. Travellers can filter by return airport, departure
airport, connections, airline, outbound and inbound times, red-eye flights and
supplied baggage allowance. **Add checked bags for all passengers** carries
a preference into review. When the airline offers suitable baggage options,
travellers can choose a bag for all seated passengers and recheck the price
before continuing. The checkbox itself incurs no charge.
A duration filter appears when the timestamps include offsets that establish
elapsed time. Filters and pagination operate on the loaded fares. A failed airport
search leaves the other airports’ fares available. Flight and hotel prices come from
their respective APIs and each has its own quote and checkout.

With a matching room and itinerary, the visible stay-length buttons compare
return fares from the selected airport, two searches at a time. Differences
exclude hotel costs. Selecting another length reuses fresh flight results for
up to 30 seconds and checks the new stay. The trip editor offers other lengths.

**View deal** opens `/holidays/[hotelId]` with the original results query.
If a hotel is missing, the deal and hotel pages offer a return to the original
search. When details cannot be loaded, travellers can also retry. Failed hotel
and rate lookups do not imply a sold-out stay or a booking or payment attempt.
The linked Caves Beach Resort deal at `/holidays/l/?masterId=449586&date=2027-01-22&nights=7&departureAirports=&rooms=2`
opens the matching Hurghada property in our catalogue, hotel 1237162.
The V Luxury Resort Sahl Hasheesh link at
`/holidays/l/?date=2027-12-04&boardBasis=&masterId=13208375&rooms=2&nights=7`
opens Hurghada hotel 5021318 with any board basis. An empty or omitted departure
airport on either link means any supported UK airport. The room value represents one
room for two adults. Travellers can change airports, stay length, board and rooms
on the deal, or return to the original results. The property card opens the
gallery, description, facilities, reviews and map. Address and coordinates come
from the hotel API. The review panel displays scores and counts when supplied.

Selecting **Hotels** opens the room and board choices for the same property,
check-in, nights and guests. Sidebar edits refresh availability in place.
A direct hotel link with no dates starts with tomorrow and one night for two
adults. Guests can explore descriptions and photos while rates load.
Changing the rate country clears the old room choice before repricing.

Each available option covers the complete requested room combination. Its card
shows the board, room facilities, rate conditions, average nightly charge and
whole-stay total. **Continue** checks the chosen rate with TBO after sign-in.
The checking screen stays open until the supplier responds. The Extras screen
shows the checked price, quote expiry and room conditions. Travellers can filter
the returned rates by board, choose another room and recheck its current price.
Accepting the checked total opens Passengers. Saving guest details opens Payment,
where the traveller can edit the details or continue to the hosted checkout.

For a combined enquiry, the same room choices sit alongside the flight itinerary.
Only services returned for that fare appear. Changing a room or flight extra
rechecks both prices before the enquiry can proceed. Transfers included in the
hotel rate appear in its conditions. **Add
flights** carries the chosen room back to the holiday deal. When a stay has no
priced offers, the hotel’s static room catalogue can still provide room names,
descriptions and photos. Those cards offer a date change.

Below the rooms, **Description**, **Reviews** and **Map** open the hotel photo
gallery, facilities, supplier review totals and address. The optional agency
review section uses the official TrustBox iframe URL from
`CUSTOMER_TRUSTPILOT_WIDGET_URL` in the web environment. It appears when the
agency supplies its own business widget, below both hotel details and holiday
deals. [Trustpilot service-review widgets](https://help.trustpilot.com/s/article/Add-a-service-review-TrustBox-widget?language=en_US)

On **Flights + Hotel**, selecting a departure checks the hotel’s whole-stay
rate and return flights independently. An Air authentication error shows the
route, a retry action and a hotel-only option. The hotel price excludes flights
until the API supplies a combined estimate. The calendar shows the selected date’s result
immediately, then checks other eligible departures in the displayed month, starting
with nearby dates and checking up to five stays at a time. Prices and availability appear as each search finishes, even
when the selected stay has no rooms. The lowest price marker appears at the end.
Switching months cancels outstanding lookups. Selecting a checked date reuses
its room search for up to 30 seconds. Failed dates remain unchecked until retried.
Hotel-only pages use a check-in picker and search just the selected stay.

Dates with inventory show the price difference from the selected stay,
or the actual room price when the selected date has no rate. Checked rates use
the same room occupancy, board filter, currency and stay length. Seven nights
from a 22 January check-in gives a 29 January check-out. With an overnight
outbound, the selected flight’s local arrival sets check-in. If the original
return flight would shorten the stay, the deal offers a search for the corrected date.
Compare return flights by departure airport or stay length and select an itinerary
to update **Your holiday**. Room selection and fare review carry the chosen dates
and party forward. A flight with changed fare or itinerary details must be selected
again after a fresh search. When a return fare matches the stay, **Continue**
opens a price review with the lowest available room on the selected board basis.
Travellers can choose another room and inspect its conditions before continuing.
Both components must use the same currency. If an explicitly selected rate
expires, the traveller chooses a current rate before continuing.
**Review a flight + hotel enquiry** carries the property, selected room names,
board, outbound and return schedules, airlines and flight numbers into the
planner. Travellers and staff can see those preferences in the saved enquiry.
Changing the dates or party in the planner clears the affected selections.
The enquiry records preferences for the travel team to recheck before booking.

Travellers can also save the reviewed itinerary to **Saved holidays** in their
account. The private shortlist keeps the hotel, room, board, flight schedules
and traveller preferences across devices. Opening a saved holiday restores its
itinerary. The traveller can edit the plan, request a package or remove it.
Saving sends no enquiry and makes no reservation. Fresh quotes supply current
availability and prices when the traveller shops again.

In mock mode, supported routes show labelled sample holidays. **View deal** opens
a monthly calendar with sample price differences, a per-person or total price view,
and alternative outbound and return itineraries. Selecting an alternative carries
its airport, times and stay length through room choice and preview checkout.
Undated searches use an example date until the traveller selects a departure.

At `/holidays?planner=1`, a traveller can edit departure airports, dates, party, rooms,
one or two destinations and travel preferences. The review calculates consecutive
check-in and check-out dates. Travellers can copy a shareable itinerary link,
browse hotels in either city, or open their account to send a package enquiry.
When a stop contains a TBO hotel, the room link carries its property and city IDs,
dates and party into that hotel’s room search. The same automatic country
selection applies when checking availability.
The second confirmation, **Send enquiry**, persists it. Staff reply in the
admin dashboard and the traveller reads the reply at `/account/enquiries`.
The planner can open TBO Air searches for the chosen party and dates. Standalone flight bookings follow the staging payment, hold, ticketing and reconciliation flow. Package enquiries remain independently tracked. [Flight booking and recovery](tbo-air-staging.md)

### Reselling an agency-quoted TBO package

An enquiry carries the traveller’s preferences. In the staff package queue at `/admin/packages`, an advisor uses the agency’s TBO package account to verify the supplier reference, net price, flight inclusion, stay, inclusions, exclusions, cancellation terms and expiry. The API computes the retail group price from the net and markup and saves an immutable offer version. The traveller sees the retail price and terms in **Account → Package offers**. Replacing an offer invalidates the prior version. A request locks the version and records the customer's acceptance and booking contact.

Staff obtain any passenger information that TBO requires through the agency’s approved channel, then reserve the complete package in TBO. Record a definite supplier confirmation or an unavailable outcome. For a timeout or ambiguous result, leave the request pending and check the original reservation before further action. Staff can share a separate traveller reference. The supplier net, agency markup and private portal references stay on the staff side. The initial offer goes to the owner's verified account email. Accepting the offer queues an acknowledgement to the booking contact in the same transaction. The worker skips the acknowledgement if the supplier outcome is already recorded. The outcome, document alerts, payment receipt and refund messages go to that booking contact. The confirmation includes the same booking reference the traveller sees in the account, using the public package ID when staff have not supplied a traveller reference. Each email links to the signed-in account.

The confirmed package has one hosted checkout when collection is enabled for the original supplier and merchant accounts. The signed payment event records receipt and email work together. An advisor reconciles the TBO cancellation and verifies the original booking reference and final customer refund before approving it. The account shows gross received and total refunded. Staff can issue customer-copy PDF vouchers, tickets, transfer documents and itineraries for the confirmed package. Each upload is linked to the owning account. Withdrawing a superseded document removes account access to that file. Email alerts link to the account. Travellers can print their confirmation or open a change or assistance request for staff review.

The Hotel and Air connections also support independent product bookings. Automated TBO package search and fulfilment require the agency’s assigned package product contract and technical access. [TBO Packages](https://www.tbo.com/tbo-packages)

### Departure suggestions

The sample package search uses the routes in its flight fixtures. Enquiries use a
shortlist of UK origins published by airports and airlines, with other airports
available as preferences for the travel team. Choosing a hotel uses its city.
Suggestions may involve connections or a ground transfer. The travel team
checks routes and seats for the traveller's dates.

The route sources below were checked on 26 November 2026. Review the links when
updating the city and gateway entries in `published-departures.ts`. The
`airport-route-directories.json` snapshot groups each origin's public destination
labels by ISO country or territory. It contains 158 labels from Edinburgh across
45 countries and territories, and 202 from Manchester across 61. Labels include
cities, island destinations and individual London airports, so multiple labels
can describe one area.

To refresh, compare the lists of destination cards on both linked airport sites,
match complete place names and countries, and check geographical exceptions
before adding them. The snapshot uses Guernsey, Jersey, the Isle of Man and the
Faroe Islands' own territory codes. It omits Manchester's Dhaka entry because
its directory country disagrees with the city's location. Update the checked
date and counts after reviewing changes. The application matches this local
snapshot without requesting the airport websites at search time.

| Destinations | Sources |
| --- | --- |
| Dubai and Bali | Emirates lists UK origins for [Dubai](https://www.emirates.com/uk/english/destinations/flights-to-dubai/) and [Bali](https://www.emirates.com/uk/english/destinations/flights-to-bali/). |
| Makkah via Jeddah, and Jeddah | [Heathrow's Jeddah and Makkah guide](https://www.heathrow.com/heathrow-blog/fly-direct-from-heathrow-to-saudi-arabia), [Birmingham's Jeddah route](https://airport.birminghamairport.co.uk/destinations/where-we-fly/jeddah/) and [Manchester's destination directory](https://www.manchesterairport.co.uk/destinations-and-guides/a-z-list-of-destinations/). |
| Madinah | Connecting itineraries from [Heathrow with Qatar Airways](https://www.qatarairways.com/en/destinations/flights-to-medina/from-london.html) and [Manchester with Turkish Airlines](https://www.turkishairlines.com/en/flights-from-manchester-1-to-medina). |
| Tokyo and Kuala Lumpur | British Airways publishes routes from London Heathrow to [Tokyo](https://www.britishairways.com/content/holidays/japan) and [Kuala Lumpur](https://www.britishairways.com/content/en/gb/flights/malaysia/kuala-lumpur). |
| Edinburgh and Manchester destination directories | [Edinburgh's destinations](https://www.edinburghairport.com/flights/destinations) and [Manchester's destinations](https://www.manchesterairport.co.uk/destinations-and-guides/a-z-list-of-destinations/). Benidorm uses the [Alicante gateway](https://www.spain.info/en/aeroplane/alicante-elche-airport/). |

### Collecting the confirmed TBO package price

An authenticated customer accepts a versioned offer and supplies its booking email.
After an authorised agent records the supplier's confirmed reservation, the owner
can pay once at `/account/packages/<offer-id>`. Both Stripe return links open this
page. The customer sees a paid balance after the signed event or gateway lookup
matches the stored payment, merchant, package, currency and amount. A receipt to
the accepted booking email is committed with that transition. Staging emails are
labelled. Payment never initiates a second supplier reservation.

Collection is off by default. Set `TBO_PACKAGE_PAYMENTS_ENABLED=true` only with
authority to collect for the recorded `TBO_PACKAGE_AGENCY_ID` in the selected
`TBO_SUPPLIER_ENVIRONMENT`. Set `TBO_PACKAGE_STRIPE_ACCOUNT_ID` to that merchant's
Stripe account, enable durable jobs and configure Stripe, the signed payment
webhook, Resend and its signed delivery webhook. The Stripe key requires access
to its own account details, Checkout Sessions and refunds. At checkout the API
checks that Stripe reports that exact account with charges enabled. A live merchant also requires payouts enabled. Staging
requires a test key and production requires a live key. Offers missing their
original agency scope require a fresh supplier-verified offer.

Disabling collection blocks new checkout and prevents the application from
returning a previously issued link. Stripe hosts existing sessions until expiry
(approximately 31 minutes from creation). To close sales immediately, expire
any open sessions at Stripe using the original account. Keep webhooks and jobs
running to reconcile payments already in flight.

Staff can record one final full or partial refund after checking a supplier
cancellation settlement, its explicit refund amount and currency, and the
original supplier confirmation in the agency account. The approval endpoint
requires both references, records the operator and queues a refund against the
original Stripe payment. The worker verifies the gateway session and final
amount, then emails the completed refund. Account status shows the gross paid
and actual amount returned. Additional settlements, payment disputes or uncertain
gateway outcomes need operator reconciliation in the original accounts. A failed or expired checkout on a confirmed package is held for the travel team to resolve. A lost response for an open session can be recovered by reconciliation and resumed from the customer account.

### Comparing hotels for the same stay

An exact property search keeps the selected hotel first. Up to three other
suggestions use the same destination and catalogue filters. Opening one checks
availability for the chosen stay. Removing the selection opens the full
destination results. On the **Hotels** tab, the check-in picker changes
the stay dates. Only the selected stay triggers a room search. The stay summary
shows the chosen room, the backend total, any supplied per-person average and
charges payable at the property.
Continue carries that room’s rate into the existing authenticated price recheck.
