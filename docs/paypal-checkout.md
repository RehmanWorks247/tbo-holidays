# PayPal Business checkout and TBO agency settlement

New hotel checkouts collect the full price by card on Stripe Checkout. This guide covers direct PayPal for flights and the handling of existing PayPal orders. For an eligible PayPal order, Best Holidays collects the retail price in its PayPal Business account. After full capture, the backend books through the agency’s TBO credentials. Customer funds settle on PayPal’s payout schedule. The agency funds its TBO account independently.

[Payment API requests, supplier responses, admin and localhost webhook testing](payment-api.md)

## Implementation and release plan

1. **Individual flight checkout.** The buyer signs in, accepts a current quote, supplies the required traveller details and continues to PayPal. The API creates one order with the stored retail amount, currency, payment ID, booking ID and merchant ID. Checkout currently supports GBP, EUR and USD. The return page shows the booking’s status.
2. **Verify and capture.** PayPal calls the API. The API posts the original event and its transmission headers to PayPal for verification using the configured webhook ID. It commits the event and its reconciliation job together before acknowledging delivery. The worker reads the order from PayPal, matches it to the local payment and payee and checks the quote deadline. An atomic database claim permits a single capture dispatch using a stable PayPal request ID. The reconciliation worker also checks the order if notification delivery is delayed. An approved or pending order can only release travel after the matching final capture completes in full.
3. **Fulfil through TBO.** A PostgreSQL transaction records successful payment, receipt work and supplier work. The worker rechecks the hotel and submits the original reservation reference using the configured [agency funding mode](payment-api.md#hotel-checkout-and-agency-settlement) and Voucher booking type. For flights it uses the fare’s hold and ticket sequence or eligible direct ticketing. Confirmation and document delivery follow supplier verification. A payment receipt can arrive before the travel documents. [Hotel recovery](booking-flow.md) · [Air ticketing](tbo-air-staging.md)
4. **Resolve exceptions.** A changed rate before dispatch enters the existing failure and refund workflow. On a lost capture response, look up the same PayPal order. The dispatch marker prevents a second charge request. A still-approved order with a dispatch marker needs operator review if reconciliation cannot resolve it. On a lost supplier response, look up the original reservation. Refunds use the original PayPal capture in the original currency. Recovery checks PayPal for the original refund before finalizing it. Compare customer gross, PayPal fees and net payout separately with the TBO invoice, debit currency and any supplier credit. A processor dispute or external reversal requires merchant review.
5. **Combined itinerary.** Individual hotel and flight bookings each own a payment. A single payment for a dynamically assembled itinerary needs one parent order, frozen prices for both components, per-component fulfilment and an explicit policy for partial success. For example, a confirmed hotel and failed ticket must reach a staff queue before promising a complete trip or releasing a refund. The existing staff-quoted TBO package has a different reservation and payment sequence. [Package workflow](booking-flow.md#reselling-an-agency-quoted-tbo-package)

## Connect a sandbox merchant

Create a PayPal developer REST app for the agency’s sandbox Business account and a separate sandbox Personal account for the buyer. Register the publicly reachable HTTPS staging API URL ending in `/api/v1/payments/webhooks/paypal` on this REST app. Subscribe to `CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.PENDING` and `PAYMENT.CAPTURE.DENIED`. The webhook ID identifies this specific subscription. A local development checkout needs an HTTPS forwarding path for these deliveries. [PayPal Orders API](https://developer.paypal.com/api/orders/v2) · [Webhook setup and verification](https://developer.paypal.com/api/rest/webhooks/rest/)

Set the following server-side values in the staging environment. Keep credentials in the secret store or ignored backend environment file.

| Setting | Value |
| --- | --- |
| PAYMENT_PROVIDER | paypal |
| PAYPAL_ENVIRONMENT | sandbox for staging, live for approved production |
| PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET | Matching REST app credentials |
| PAYPAL_MERCHANT_ID | Receiving Business account’s merchant ID |
| PAYPAL_WEBHOOK_ID | Subscription ID for the same app and environment |
| WEB_ORIGIN | The customer storefront origin |
| JOBS_ENABLED | true with PostgreSQL and Redis available |

Use the existing TBO staging profile. For flights, configure the certified Air profile, reads and `TBO_AIR_BOOKINGS_ENABLED=true`. Enable these gates on the intended staging instance. A booking sends a real request to that supplier environment. Set up the existing transactional email provider and verified sender to exercise delivery. Apply the checked-in migration using `pnpm db:deploy`. Drain or reconcile outstanding payments and refunds against their original merchant and provider before switching an existing deployment.

## Acceptance

Run `pnpm test:providers` with the dedicated test database. The PayPal simulation exercises the HTTP orders, capture, notification verification and refund paths using synthetic data. It also exercises duplicate approval through PostgreSQL and the hotel fulfilment worker. Hotel provider acceptance exercises Stripe card checkout, the customer voucher, receipts and refunds. With direct PayPal selected, the hotel endpoint rejects new checkout and the Air simulation exercises ticketing.

For agency acceptance, complete one sandbox checkout with a sandbox buyer, approve it and close the browser before the return page. Verify the gross capture in the agency merchant account, one receipt and one supplier reservation. Match the supplier invoice to the agency ledger debit and currency and verify the issued ticket number for each passenger. Exercise a changed price, a declined or pending capture, a lost response and a confirmed refund. Verify PayPal merchant eligibility, supplier settlement, traveller sales permission and the package terms applicable to the business before live sales. [Account-specific outstanding checks](launch-handover.md#production-launch-checklist)
