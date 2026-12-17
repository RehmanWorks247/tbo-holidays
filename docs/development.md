# Development

## Setup and ownership

Use Node 24, pnpm 11.9 and the root README setup commands. Root `.env` belongs to
Nest/database commands; `apps/web/.env.local` belongs to Next. Never commit either
file or put a secret in a `NEXT_PUBLIC_*` setting. The committed examples contain
local defaults and disabled provider gates only.

After schema changes, generate Prisma and apply reviewed migrations with
`pnpm db:generate` and `pnpm db:deploy`. Never reset a shared or ordinary application
database for tests. The dedicated `TEST_DATABASE_URL` must name a test database;
apply its migrations with `pnpm --filter @hotel/api db:test:deploy`.

Shared contracts build before dependent checks through Turbo. During a running
dev session, rebuild them with `pnpm --filter @hotel/contracts build` after schema
changes. Frontend features remain under `features`; routes only compose them.
API controllers validate/delegate, and services own domain rules. Money uses
checked integer minor units in the six supported currencies; no browser total
or supplier wire DTO crosses the authority boundary.

### Run the account storefront on localhost

Use this profile with a populated local hotel catalogue, the agency's verified
staging hotel credentials and matching development Clerk keys in the environment
files above. It supports account sign-in, saving, enquiries, hotel availability
and room review. The two commands use the account storefront ports documented in
the launch handover.

From the repository root on macOS or Linux, start PostgreSQL and Redis, generate
the client, apply reviewed migrations and build the API.

```sh
pnpm infra:up
pnpm db:generate
pnpm db:deploy
pnpm --filter @hotel/contracts build
pnpm --filter @hotel/api build
```

Run the API in one terminal. The origin must match the URL used in the browser.

```sh
NODE_ENV=development HOST=127.0.0.1 PORT=4116 \
WEB_ORIGIN=http://localhost:3116 CLERK_AUTHORIZED_PARTIES=http://localhost:3116 \
HOTEL_DATA_MODE=live TBO_SUPPLIER_ENVIRONMENT=staging TBO_READS_ENABLED=true \
TBO_PACKAGE_AGENCY_ID=local-staging-demo TBO_PACKAGE_PAYMENTS_ENABLED=false \
TBO_CATALOG_SYNC_ENABLED=false TBO_BOOKINGS_ENABLED=false TBO_CANCELLATIONS_ENABLED=false \
TBO_AIR_ENVIRONMENT=staging TBO_AIR_READS_ENABLED=false TBO_AIR_BOOKINGS_ENABLED=false \
TBO_AIR_RELEASES_ENABLED=false TBO_AIR_REFUNDS_ENABLED=false \
JOBS_ENABLED=false PAYMENT_PROVIDER=disabled EMAIL_PROVIDER=disabled pnpm --filter @hotel/api start
```

Run the web server in a second terminal and open [the account storefront](http://localhost:3116).
Use the hotel account's verified rate currency in `apps/web/.env.local`.

```sh
NEXT_PUBLIC_SITE_URL=http://localhost:3116 \
NEXT_PUBLIC_API_URL=http://localhost:4116/api/v1 API_INTERNAL_URL=http://127.0.0.1:4116/api/v1 \
NEXT_PUBLIC_HOTEL_SUPPLIER_ENVIRONMENT=staging NEXT_PUBLIC_HOTEL_STAGING_CHECKOUT=true \
pnpm --filter @hotel/web exec next dev --hostname localhost --port 3116
```

The [API readiness check](http://localhost:4116/api/v1/health/ready) verifies
the database and Redis. The [hotel catalogue response](http://localhost:4116/api/v1/hotels/catalog?pageSize=1)
includes the current property count. [Air staging setup](tbo-air-staging.md)
covers enabling flight searches once the agency has access from the host.

## API routes

All routes below use `/api/v1`. JSON responses are `{data, requestId}`; safe errors
are `{code, message, requestId, details?}`. Document downloads intentionally return
escaped `text/html` attachments instead of a JSON envelope.

| Route                                                                | Access and behavior                                                   |
| -------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `GET /health/live`, `/health/ready`                                  | Public liveness and dependency readiness                              |
| `GET /hotels/catalog`, `/hotels/suggestions`, `/hotels/destinations` | Stored normalized catalogue; no browser-triggered worldwide import    |
| `GET /hotels/search`, `/hotels/:id`                                  | Validated availability / normalized hotel content                     |
| `GET /hotels/seo-index?page=1&pageSize=5000`                         | Active hotel IDs/timestamps for sitemaps; database only               |
| `GET /hotels/places/suggestions`, `POST /hotels/places/resolve`      | Optional Google location search; bounded and matched to own catalogue |
| `POST /hotels/recheck`                                               | Authenticated opaque rate becomes an owned quote                      |
| `GET /users/me`, `PATCH /users/me`                                   | Owned profile                                                         |
| `GET /users/me/favorites`, `/users/me/favorites/ids`                 | Owned paginated snapshots / membership IDs                            |
| `PUT`, `DELETE /users/me/favorites/:hotelId`                         | Idempotent owned hotel saving/removal                                 |
| `POST /bookings`                                                     | Quote consumption and idempotent owned intent                         |
| `GET /bookings?view=all&page=1&pageSize=12`                          | Owned history; views all/upcoming/current/past/cancelled              |
| `GET /bookings/:id`                                                  | Owned status, terms, payments/refunds and contacts                    |
| `PATCH /bookings/:id/guests`                                         | Validated occupancy; locked after payment reservation                 |
| `GET /bookings/:id/document?type=receipt\|voucher`                   | Owned, eligible, non-cacheable printable HTML                         |
| `POST /bookings/:id/cancel`                                          | Request review or accept an exact unexpired penalty                   |
| `GET /payments/methods/:bookingId`, `POST /payments/checkout`        | Ownership/readiness checked; provider-hosted payment                  |
| `POST /payments/webhooks/:provider`                                  | Verified original-body payment events                                 |
| `POST /notifications/webhooks/resend`                                | Verified Svix email delivery events                                   |
| `GET /admin/bookings`, `/admin/operations`                           | Internal ADMIN role                                                   |
| `POST /admin/operations/:id/retry`                                   | Audit and resume existing pending work                                |
| `POST /admin/bookings/:id/cancellation-quote`                        | Verified penalty quote for customer acceptance                        |
| `GET /admin/catalog-sync`, `POST /admin/catalog-sync/retry`          | Durable import status and same-run recovery                           |

## Provider configuration

Authentication uses matching Clerk web/backend configuration and explicit allowed
origins. Set `WEB_ORIGIN` to the customer-facing scheme, host and optional port.
Include that origin in `CLERK_AUTHORIZED_PARTIES`. The API normalizes trailing
slashes and rejects path segments, credentials, wildcards, queries and fragments.
Production API validation requires HTTPS origins and rejects a development Clerk
secret. Configure the production instance's domain and its Google OAuth client
before enabling customer Google sign-in. [Clerk production setup](https://clerk.com/docs/guides/development/deployment/production).
Set the public publishable key and server secret before deploying sign-in. A
missing pair shows an unavailable setup state, never a synthetic session. Roles
come from the internal user table, not editable customer profile fields.

TBO reads, booking creation and cancellation have separate disabled-by-default
gates. Read [integration status](../apps/api/src/modules/tbo/INTEGRATION.md) and
validate the account before enabling any of them. The durable 15-day catalogue
requires `TBO_CATALOG_SYNC_ENABLED` and verified reads; optional per-hotel hydration
and verified-completeness deactivation have their own switches. Set pacing to the
approved quota. See [catalogue operations](catalogue-sync.md).

For direct PayPal Business checkout see the [merchant setup and acceptance plan](paypal-checkout.md).

For Stripe, set `PAYMENT_PROVIDER=stripe`, API/webhook credentials, and merchant
payment methods. Checkout also requires supplier-booking and durable-job readiness.
Webhook events, returned session identity, amount/currency and test/live mode must
match the reservation. Use hosted card/Klarna/PayPal flows; do not add raw card
fields. Final method eligibility belongs to Stripe. Klarna repayments belong to
Klarna, not an application installment ledger.

Pair Stripe test keys with a TBO sandbox. Confirm both provider accounts before
enabling supplier booking in a live deployment. Stripe Checkout sessions request
31 minutes to allow for transit within Stripe’s minimum session lifetime. The
backend checks the original quote before opening checkout and independently
checks price, availability and the fulfillment deadline after payment.

For a local hotel checkout smoke test, set `E2E_WEB_URL`, `E2E_API_ORIGIN`,
`E2E_TBO_HOTEL_NAME`, `E2E_TBO_CHECK_IN` and `E2E_TBO_CHECK_OUT` for an available
refundable room. Run `pnpm --filter @hotel/web test:staging-room-review --stripe-checkout`.
It follows the payment button to Stripe test Checkout and checks the displayed
amount against the accepted TBO quote. The test stops before submitting payment.

For Resend, set `EMAIL_PROVIDER=resend`, API key, verified plain-email sender and
webhook secret. The production API checks the webhook secret at startup when
Resend is enabled. Configure the provider to send authenticated delivery events to
the notification webhook. Verify sender-domain DNS and delivery before live use.
For local testing without a domain, [configure the temporary sender](booking-flow.md#resend-setup-and-email-preferences). The account page controls reminders and opt-in emails.

`GOOGLE_PLACES_API_KEY` is backend-only. Enable Places API (New), restrict the key
and configure quotas/budgets. Google suggestions are a selection aid, not hotel
inventory. The application does not persist bulk Google content. Review provider
attribution/data rules and publish applicable terms/privacy notices before launch.
Without a key, the independent database suggestions continue working.

Set web `NEXT_PUBLIC_SITE_URL` to the public HTTPS origin for canonicals/sitemaps.
`API_INTERNAL_URL` can override the server's API address; it must include the
versioned prefix. The browser still uses `NEXT_PUBLIC_API_URL`. Public variables
are built into the web bundle. Do not expose an internal URL or secret through
public settings.

## Security and operation

Next uses nonce-based CSP and standard security headers; private pages/documents
are non-cacheable. New account, admin and integration copy is currently English
where no existing translation exists and is marked accordingly. Existing locale
coverage does not imply complete translation of every new flow.

API CORS is restricted to `WEB_ORIGIN`. `TRUSTED_PROXY_HOPS=0` is the direct-access
default; change it only for a verified reverse-proxy topology with blocked direct
access. Throttling is per process: multi-replica deployment needs distributed
edge/shared controls, including quotas for expensive supplier/Places requests.

Logs allow only safe IDs, paths, operations and error codes. Bodies, query strings,
credentials, provider tokens and guest/contact data must not be logged. Database
snapshots and notification payloads contain personal data; establish retention,
access, export/deletion, encrypted backups and tested restoration before launch.

`/admin` exposes catalogue age/progress, pending/exhausted outbox work, unresolved
bookings/refunds and verified cancellation quoting. Retrying work must preserve
its original identities. Do not delete reservations or manually call Book/Cancel/
refund to fix unknown outcomes. Monitor email delivery failures in addition to
outbox failures and provider reconciliation.

## Verification

Required checks are `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, plus
`pnpm test:integration` for transactional changes against the dedicated test DB.
Frontend tests cover transport contracts, mandatory terms, escaping, CSP, locale
behavior and hotel UI. Backend tests cover money, mapping, provider signatures,
idempotency, concurrency and recovery. Tests use controlled fixtures and do not
establish supplier certification, real merchant eligibility or email delivery.

Before live sales, exercise browser authentication/return paths, favorites across
accounts/devices, history pages, hosted payment return/failure/late-success,
changed/unavailable rates, supplier ambiguity, reviewed cancellation, partial
refunds and notification delivery using approved sandboxes. Verify deployment
TLS, CSP/Clerk behavior, secrets, migrations, backups, alert routing, distributed
rate limits and operational ownership. Search Console validation is separate from
SSR/sitemap implementation; ranking is not guaranteed.

For local errors: check Docker/loopback ports, rebuild contracts after changes,
regenerate Prisma after migrations, and read named provider configuration errors.
Resolve the cause of exhausted durable work before using admin retry. `pnpm
infra:down` preserves data volumes; never remove them as a routine test step.

## Release rehearsal

Run `pnpm launch:check` to inventory the current launch settings without exposing
their values. See [the launch handover](launch-handover.md) for acceptance and
the outstanding provider inputs. When serving a configured Clerk development
instance locally, use the same hostname in the URL, CORS/Clerk origins and
`next start -H localhost`. Mixing 127.0.0.1 and localhost can cause a self-proxy
loop. The database-backed browser preview uses explicitly disabled sign-in and
a read-only API. Keep the normal API composition for authenticated package
enquiries and bookings.
