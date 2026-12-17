# Best Holidays payment and supplier API

Best Holidays is the merchant receiving the traveller’s retail payment. TBO separately fulfils the reservation under the agency’s supplier contract. The application owns the order, matches the two sides and gives the traveller access to the verified result. Hotel checkout creates a card-only Stripe Checkout Session for the accepted price. The customer enters the billing address on Stripe’s page. A verified payment event or authoritative lookup starts hotel fulfilment. The PayPal sequence below applies to eligible flights and outstanding PayPal orders. For staff-quoted packages see the [package flow](booking-flow.md#reselling-an-agency-quoted-tbo-package).

## Hotel checkout and agency settlement

The traveller pays the price shown in the owned quote. The worker pays TBO the supplier fare using one agency funding mode selected by server configuration. For example, with a £110 supplier fare and a £10 markup, Stripe collects £120 from the traveller. TBO receives a £110 booking request. The app never sends the traveller’s payment details to TBO.

```mermaid
sequenceDiagram
    actor Traveller
    participant App as API and database
    participant Stripe as Stripe Checkout
    participant Worker as Booking worker
    participant Issuer as Stripe Issuing
    participant TBO as TBO Hotel
    App->>TBO: Search, then PreBook with agency mode
    opt Agency card
        App->>Issuer: Check virtual card without number or security code
    end
    App-->>Traveller: Owned quote, price and terms
    Traveller->>App: Accept quote, submit guests and request checkout
    App->>Stripe: Create one session using the retail total
    Traveller->>Stripe: Enter card and billing address
    Stripe->>App: Signed payment event
    App->>App: Verify identity and total, commit receipt and booking work
    Worker->>TBO: Repeat PreBook and compare the accepted terms
    Worker->>Worker: Claim the single booking attempt
    opt Agency card
        Worker->>Issuer: Retrieve only the required virtual card fields
    end
    Worker->>TBO: Book at the verified supplier fare
    Worker->>TBO: BookingDetail with original payment mode
    alt Matches the confirmed stay and settlement
        Worker-->>Traveller: Make the voucher available
    else Missing or contradictory evidence
        Worker->>App: Keep the original references for reconciliation
    end
```

| `TBO_HOTEL_PAYMENT_MODE` | Agency funding | What goes into `Book.PaymentInfo` |
| --- | --- | --- |
| `Limit` (default) | TBO agency credit line | The worker omits the object. No Issuing access is needed. |
| `SavedCard` | The agency card already saved with TBO | Only `CvvNumber`. The API cannot select or verify a particular saved card. Confirm the pairing with TBO before setting `TBO_SAVED_CARD_VERIFIED=true`. Reconfirm on any card or account change. |
| `NewCard` | An existing agency virtual card supplied for this booking | Number, security code, two-digit month, four-digit year, individual holder’s given and family names, billing address, amount and currency. The worker uses the field table spelling `CardHolderLastName`. Confirm the casing with TBO. |

**Enabling a card mode.** First confirm that the assigned TBO account permits this method and the destination is the approved HTTPS service. Configure the same mode on API and worker. Use an active, unexpired Stripe Issuing virtual card with a matching currency, `TBO_ISSUING_CARD_ID` and a separate restricted `TBO_ISSUING_SECRET_KEY` with the necessary Issuing reads. Use test credentials for staging and a separate live profile for production. The adapter retrieves an existing card. It cannot create one. NewCard needs a complete individual cardholder and billing address. A company-only record without those fields fails validation. [Stripe Issuing card retrieval](https://docs.stripe.com/api/issuing/cards/retrieve) · [Issuing card fields](https://docs.stripe.com/api/issuing/cards/object)

**Handling sensitive data.** The worker processes agency card data in memory during the one dispatch attempt. Review PCI DSS scope, issuer permissions and supplier terms before enabling this path. Disable request and response capture in proxies, traces and monitoring. Never place a card number or CVC in configuration, support messages, logs, test exports or persistent storage. PCI SSC prohibits keeping verification codes after authorization, even if encrypted. [PCI SSC FAQ 1280](https://www.pcisecuritystandards.org/faqs/1280/)

**Limits and failure handling.** Card modes require exactly one matching billing option for the same supplier fare and currency with zero convenience charges. The app declines unverified fees, conversion and fractional minor units. Configuration changes cannot substitute another card on an accepted quote. A known failure before Book after payment queues a full refund. A missing Book response requires a lookup. A different settlement currency or amount holds the voucher for staff review. Customer cancellation follows a separate penalty and refund process.

**Recovering a checkout.** A signed Stripe event at `POST /api/v1/payments/webhooks/stripe` or an authoritative lookup must match the original booking, payment, session, currency and amount. A lost session-creation response triggers lookup of the original attempt. A unique matching open checkout can be resumed while both the quote and checkout remain valid. Repeated submissions use the original idempotency key. A later paid event still requires fresh supplier validation. A refund always targets the verified original payment.

See the [interactive hotel payment map](tbo-api/index.html#funding), [Book field table](tbo-api/index.html#h-Book) and [booking lifecycle](booking-flow.md). Run `pnpm test:providers` against local simulators and the dedicated test database to exercise all three modes, issuer failure, duplicate events, booking recovery, cancellation and refund.

## PayPal approval and capture

```mermaid
sequenceDiagram
    actor Buyer
    participant App as Best Holidays API and worker
    participant DB as Agency PostgreSQL
    participant PP as PayPal
    participant TBO
    participant Mail as Email provider
    Buyer->>App: Accept quote and submit traveller details
    App->>DB: Reserve payment on owned booking
    App->>PP: Create order for retail price
    Buyer->>PP: Approve hosted checkout
    PP->>App: Signed approval via public HTTPS
    App->>PP: Verify webhook signature
    App->>DB: Save event and reconciliation work
    App-->>PP: HTTP 200
    App->>PP: Read order, claim capture locally, capture and read result
    App->>DB: Commit full payment, receipt work and fulfilment work
    App->>Mail: Send payment receipt
    App->>TBO: Hotel PreBook and Book, or Air booking and ticketing
    App->>TBO: Verify original hotel reservation or ticketed itinerary
    App->>DB: Persist references and confirmation email work
    App->>Mail: Send customer confirmation with account link
    Buyer->>App: Sign in and download verified documents
```

## Who holds each record

| System | Authoritative record | Agency operation |
| --- | --- | --- |
| Stripe Checkout | Hotel Checkout Session, payment, refunds and payout | Verify the signed payment event, amount, currency and original payment identity. |
| PayPal Business | Customer order, capture, refund, fees and payout | Match the customer gross and currency to the payment, then reconcile fees and bank settlement separately. |
| TBO agency account | Supplier reservation, ticket issuance, agency invoice, credit limit and actual debit or credit | Reconcile using the original supplier reference and statement, including billing currency. TBO has no callback from the buyer’s PayPal checkout in this integration. |
| Best Holidays PostgreSQL | User/role, quote, accepted retail price, supplier snapshot, payment and refund references, booking, documents, webhook IDs, outbox and email delivery | Show each order’s status and provide an audit trail. Redis delivers queued work. PostgreSQL retains the recoverable state. |
| Email provider | Message acceptance and delivery or bounce | An accepted API send and a delivered email are distinct statuses. Match provider delivery events by message ID. |

The supplied Hotel v2.1 interface supports `Limit`, `SavedCard` and `NewCard` agency funding on the booking. It has no separate customer wallet, transfer or top-up call. TBO operates its own systems. The app needs its existing database and agency credentials, with no direct access to TBO’s database. The public TBO flight balance method belongs to a separate API family. Access, a shared hotel/Air balance, settlement timing and conversion terms must be confirmed for this agency. A balance read can assist staff reconciliation. It cannot fund or reserve a booking. [Supplied hotel reference](../apps/api/src/modules/tbo/API_REFERENCE.md) · [TBO GetAgencyBalance](https://apidoc.tektravels.com/flight/getagencybalance.aspx)

## Customer checkout endpoints and the PayPal adapter

The public application API prefix is `/api/v1`. Requests from the traveller use their Clerk session. The values below illustrate a £120.00 payment with a hypothetical £100.00 supplier cost. Hotel checkout uses the Stripe adapter. Direct PayPal order examples apply to flights and earlier PayPal hotel orders. Identifiers in angle brackets stand for server-issued values.

| Direction and operation | Request | Response and effect |
| --- | --- | --- |
| Browser → API, hotel `GET /payments/methods/:bookingId` or Air `GET /payments/flights/methods/:bookingId` | Owned booking ID | Available provider and methods, or reason checkout is unavailable. |
| Browser → API, `POST /payments/checkout` or `POST /payments/flights/checkout` | `{"bookingId":"<booking UUID>","idempotencyKey":"<stable UUID>"}` | `paymentId`, status and, when available, a hosted redirect. The backend reads the immutable amount and currency. |
| API → PayPal, `POST /v1/oauth2/token` | REST app Basic authentication and form `grant_type=client_credentials` | Server-only bearer token. |
| API → PayPal, `POST /v2/checkout/orders` | CAPTURE intent, one purchase unit, original booking/payment IDs, merchant ID, gross retail money and return/cancel URLs | Order ID and approval link. The backend also reads `GET /v2/checkout/orders/{id}` and verifies ownership, price and payee. |
| PayPal → API, `POST /payments/webhooks/paypal` | Original JSON event and PayPal transmission headers | Verify with PayPal, persist an event and work atomically, then return 200. A duplicate notification can be acknowledged again. |
| Worker → PayPal, `POST /v2/checkout/orders/{id}/capture` | Empty JSON object and stable `PayPal-Request-Id` after a durable claim | Read the order and require the completed final capture for the entire expected amount, currency, merchant and reservation. Payment approval and the browser return alone cannot trigger fulfilment. |
| Worker → PayPal, `POST /v2/payments/captures/{captureId}/refund` | Agreed amount/currency, internal refund reference as `invoice_id`, stable request ID | Match refund status and amount. For uncertain replies use the order’s linked refunds and `GET /v2/payments/refunds/{refundId}`. |

Before checkout the hotel storefront uses `POST /hotels/recheck`, `POST /bookings` and `PATCH /bookings/:id/guests`. Flights use `POST /flights/search`, `POST /flights/recheck` and `POST /flights/bookings` with the signed-in traveller’s accepted quote and passenger details. The customer can read the resulting order on `GET /bookings/:id` or `GET /flights/bookings/:id` and fetch its available document from the matching `/:id/document` route. The API checks ownership on every protected read and mutation. [Customer API and booking lifecycle](booking-flow.md)

Example purchase unit inside the create-order request

```json
{
  "reference_id": "<booking UUID>",
  "custom_id": "<payment UUID>",
  "amount": { "currency_code": "GBP", "value": "120.00" },
  "payee": { "merchant_id": "<agency merchant ID>" }
}
```

An approval event carries `id`, `event_type: "CHECKOUT.ORDER.APPROVED"` and `resource.id` for the order. Capture events carry the order ID in `resource.supplementary_data.related_ids.order_id`. The listener sends the event and transmission ID, time, signature, algorithm, certificate URL and configured webhook ID to `POST /v1/notifications/verify-webhook-signature`. It requires `verification_status: "SUCCESS"`. Provider lookup also handles a delayed event. If a capture was dispatched and its result is uncertain, the application reconciles the original order. If the create-order reply is lost before its order ID is stored, the attempt needs operator review against the original payment reference. A new payable reservation must not be opened while the first outcome is unresolved. [PayPal Orders](https://developer.paypal.com/api/orders/v2/) · [PayPal webhooks](https://developer.paypal.com/api/rest/webhooks/rest/) · [Implementation and settings](paypal-checkout.md)

## Hotel requests and responses

All hotel calls go from the agency server to its assigned HTTPS endpoint using server-side Basic authentication. The browser receives expiring application offer and quote IDs. The supplier booking token stays on the server. These are field projections. The linked v2.1 reference gives the complete documented fields, nesting, status codes and spec discrepancies for each method.

| Hotel call | Data sent | Data used from response |
| --- | --- | --- |
| `GET /CountryList`, `POST /CityList` | No body, then a country code | Countries and candidate destinations. |
| `POST /TBOHotelCodeList`, `POST /HotelDetails` | City and detail flag, then selected hotel codes | Supplier property identifiers and hotel content. |
| `GET /hotelcodelist` | No body, optional internal verification | A validated array of property IDs. The CLI reports a count. |
| `POST /Search` | Dates, hotel codes, guest nationality, per-room occupancy and supplier filters | Hotel code, currency, room combinations, booking code, total fare/tax, supplements and conditions. |
| `POST /PreBook` | Selected `BookingCode` and configured `PaymentMode` | Revalidated bookable unit, currency, supplier price, selling floor, cancellation terms and mandatory charges. Repeat before committing after payment. |
| `POST /Book` | Verified supplier rate token and net fare, stored references, hotel guest groups, contact and optional preference, `Voucher`, agency mode and applicable card fields | Status and TBO confirmation number. Persist dispatch first and verify details before publishing the voucher. |
| `POST /BookingDetail` | Original `BookingReferenceId` or `ConfirmationNumber` plus the original `PaymentMode` | Match confirmation, stay, room, booking and voucher statuses and billing amount/currency. The hotel’s own confirmation number can arrive later. |
| `POST /BookingDetailsbasedondate` | Same dispatch date for `FromDate` and `ToDate` | Recover a unique agency-history row matching the original reference and stay, then verify through BookingDetail. |
| `POST /Cancel` | Original TBO confirmation after approved terms and a durable cancellation claim | Verify cancellation and settlement. Supplier credit and customer refund can differ. |

The default credit-line booking uses the following synthetic request.

```json
{
  "BookingCode": "<server-held rechecked rate>",
  "ClientReferenceId": "<original client reference>",
  "BookingReferenceId": "<original lookup reference>",
  "TotalFare": 100.00,
  "BookingType": "Voucher",
  "PaymentMode": "Limit",
  "EmailId": "traveller@example.test",
  "PhoneNumber": "+447700900000",
  "CustomerDetails": [
    { "CustomerNames": [{ "Title": "Ms", "FirstName": "Example", "LastName": "Traveller", "Type": "Adult" }] }
  ]
}
```

A Book acknowledgement includes `Status` and `ConfirmationNumber`. BookingDetail returns `BookingDetail.BookingStatus`, `VoucherStatus`, confirmation identifiers and room fare/currency. A timeout leaves the original dispatch open for lookup. A confirmed booking with a billing mismatch enters staff review and the travel voucher is withheld. The agency’s prior staging run quoted **GBP 122.18** and reported **USD 156.39** on confirmation. The actual debit, currency terms and invoice still need matching on the agency statement. [Hotel v2.1 field reference](../apps/api/src/modules/tbo/API_REFERENCE.md) · [Staging evidence](../apps/api/src/modules/tbo/INTEGRATION.md)

## Flight requests and responses

Air uses its own credentials, assigned service URLs and approved server IP. The hotel Limit field belongs to the hotel contract. The Air adapter sends the supplied itinerary format, including `PaymentMode: 0`; the meaning for this agency’s credit line requires TBO confirmation.

| Air call | Data sent | Data used from response |
| --- | --- | --- |
| `ValidateAgency` | `UserName`, `Password`, `IPAddress`, `BookingMode: "API"` | Private `TokenId` for subsequent operations. |
| `Search`, `FareRule`, `FareQuote`, `SSR` | Itinerary, cabin, passenger counts, private trace/result references and selected eligible services as applicable | Segments, fare/rule changes, required documents, fare and ancillary currency/amounts. The customer accepts the final retail quote. |
| `Book` for supported GDS fares | Original result, token, tracking ID, IP, original agency reference, accepted itinerary/segments, passenger and fare data | Validate success, identity, change flags, supplier booking ID and PNR. A hold alone cannot release a ticket. |
| `Ticket` | Verified hold identifiers and itinerary, or eligible direct low-cost itinerary with passenger and service data | Supplier acknowledgement. Look up the same reservation after dispatch. |
| `GetBookingDetails` | Original supplier or agency identifiers as available and token | Verify itinerary, passenger match, `Ticketed` and individual `Passenger[].Ticket.TicketNumber` with valid statuses. Release the customer document only after verification. |
| `ReleasePNR` | Original unreleased hold and identifiers | Verify release via lookup. A release acknowledgement by itself cannot determine the refund. |
| `RefundApi` | Full booking, passenger and sector IDs, `ProcessType: 2`, `TaskType: 1` for quote and `2` for submission | Supplier credit quote, currency, applicability and credit-note evidence. Staff verify final settlement before the separately approved customer gateway refund. |

For example, the worker with a known PNR sends this lookup to the assigned `GetBookingDetails` route. The private token is attached server-side.

```json
{"PNR":"DEMO01","FirstName":"Example","LastName":"Traveller","TokenId":"<agency session>"}
```

A matching issued itinerary includes these fields inside `Itinerary`. The adapter also checks the other required fields, including the itinerary segments and the traveller’s booked fare, before release.

```json
{
  "BookingId": 101,
  "PNR": "DEMO01",
  "Ticketed": true,
  "Passenger": [{
    "FirstName": "Example",
    "LastName": "Traveller",
    "Ticket": {"TicketNumber":"1234567890123","Status":"OK"}
  }]
}
```

The complete request builder and runtime-validated reply shapes are versioned with the app. TBO Air authentication for the configured staging account has failed, so issued ticket numbers in the automated demonstration are fixtures. [Air request and ticket mapping](../apps/api/src/modules/tbo/tbo-air-booking.ts) · [Air integration and account certification cases](tbo-air-staging.md) · [TBO Air certification](https://dealint.tboair.com/APIDocument/Certification.aspx)

## Customer documents, email and admin

A verified payment schedules a payment receipt. A verified hotel with acceptable billing schedules a hotel confirmation. A ticketed and verified flight schedules a ticket email. Best Holidays sends these emails with a protected booking link and renders customer-facing HTML downloads using supplier-confirmed references and ticket numbers. This flow does not promise an original airline PDF attachment. For issued staff-quoted package PDFs, see the separate package workflow. The production email provider reports delivery and bounce through `POST /api/v1/notifications/webhooks/resend`; a dedicated HTTPS endpoint is needed for those callbacks as well. The PayPal tunnel below forwards a single route.

Staff sign in to the Best Holidays storefront with their own Clerk identity. After a verified staff identity has a local user record, an authorized database administrator can grant that exact Clerk user ID the internal `User.role = ADMIN` in the intended database. Customers default to `USER`. The API enforces the role. The TBO agent login gives access to supplier statements and reservation servicing and cannot grant this site role.

Open `/admin/bookings` to review fulfilment, supplier billing differences, pending flight/cancellation work, delivery problems and exhausted jobs. The admin API exposes `GET /admin/bookings`, `GET /admin/operations` and audited `POST /admin/operations/:id/retry`. A retry resumes the original durable work under its existing claims. For uncertain charges, reservations or refunds, compare original references in PayPal, TBO and the app before taking action. [Operations guide](development.md)

## Verify on localhost

1. Start the application, PostgreSQL, Redis and the fulfilment worker with the appropriate sandbox settings in the [checkout guide](paypal-checkout.md). The storefront and admin can remain local.
2. Run `node scripts/paypal-webhook-tunnel.mjs` with `cloudflared` installed. Copy the printed HTTPS hostname and append `/api/v1/payments/webhooks/paypal`. Keep that process running. It forwards only JSON POSTs to that path on loopback port 4000, preserves the original body and PayPal headers and returns the API status. A GET to that path returns 405. Any unrelated route returns 404. A disabled payment provider returns 404 on POST. [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
3. Register that full URL on the agency’s **sandbox REST app** and configure its webhook ID in the API. Subscribe to order approval and capture completed, pending and denied events. Restart with the matching sandbox merchant and credentials. The quick hostname changes on restart. Update the subscription and verify the active webhook ID whenever it changes.
4. Use the sandbox Personal buyer to approve an actual sandbox Business order. In PayPal’s event history verify the delivery and HTTP 200, then match the order, capture, internal booking and supplier references. This implementation uses PayPal postback verification. PayPal’s illustrative **webhook simulator** cannot pass that verification. Genuine events from sandbox orders can. [PayPal listener verification](https://developer.paypal.com/api/rest/webhooks/rest/)
5. To repeat the isolated browser demo with Docker, Postman CLI, Chrome, development Clerk keys and cloudflared installed, run the command below. It creates temporary PostgreSQL, Redis, SMTP inbox and a second restricted tunnel. Hotel, Air, PayPal and the email service use private simulations. The browser exercises checkout and downloads, the synthetic approval crosses public HTTPS, and a per-run token restricts access to the simulated receiver. Mailpit receives the messages over SMTP. The runner removes temporary services on exit and archives customer document and inbox evidence under `test-results`.

```sh
TEST_CHECKOUT_GATEWAY=paypal CHECKOUT_CLOUDFLARE=true pnpm test:clerk-checkout
```

For hands-on testing after building the API, run `TEST_CHECKOUT_GATEWAY=paypal CHECKOUT_CLOUDFLARE=true node apps/web/e2e/checkout-acceptance.mjs --interactive`. The demo leaves two signed-in Chrome windows open after verification. Use the traveller window to repeat purchases and the staff window for operations. The traveller browser can exercise flight payments and verify that PayPal hotel checkout is unavailable. Close the test browser or interrupt the command to remove its temporary database, services and identities.

Use `pnpm test:integration` and `pnpm test:providers` against the dedicated test database for duplicate callbacks, failed verification, recovery, cancellations, refunds and provider contracts. To sign off a real sandbox sale, retain the capture ID, matched supplier debit/invoice, verified voucher or per-passenger ticket numbers and delivered email for a controlled recipient. Real supplier acceptance, actual funding terms and real email delivery require credentials and access to those systems.
