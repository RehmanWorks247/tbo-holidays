# Best Holidays

A TypeScript hotel and flight booking platform built as a pnpm/Turborepo monorepo. Next.js handles the customer experience; one NestJS application owns authentication, supplier access, pricing, payments and durable booking workflows.

The repository includes customer accounts, saved hotels, booking history, a durable 15-day hotel catalogue import, hosted payments, supplier booking/cancellation adapters and transactional email. Provider gates default off. **This is not evidence of production certification:** TBO account behavior, merchant payment eligibility, email delivery and deployment/recovery controls must be verified before live sales. An explicit read-only hotel preview supplies labelled fictional inventory for development and never simulates successful payments or bookings.

The standalone Flights search supports TBO Air fare review, passenger services, hosted checkout and ticketing. Staging is the default. An approved production agency can configure its assigned Air endpoints and live merchant account. The [Air setup and certification guide](docs/tbo-air-staging.md) covers credentials, feature gates, supplier access status and the eleven certification cases.

See the [project blueprint](docs/project-blueprint.md) for the product vision, hotel-first launch scope, future flight plus hotel trips, and delivery gates.

The [production launch checklist](docs/launch-handover.md#production-launch-checklist) names the owner, provider inputs and acceptance evidence for each step. Customers can use [the holiday planner](http://localhost:3000/holidays?planner=1)
to build a one- or two-city trip and send an account-owned flight and hotel enquiry.
The team can answer enquiries in the admin dashboard. A signed-in traveller can recheck the selected room and return flights together, see the two prices and their combined total, and send those choices with the enquiry. Run `pnpm launch:check --all` to see which production settings are still needed for hotels and flights.

## Stack

- Next.js 16.4.5 App Router, React 19, Tailwind 4, local shadcn/ui and Radix primitives, next-themes
- TanStack Query, React Hook Form, Zod and Clerk
- NestJS modular monolith, PostgreSQL, Prisma 6.19.3, Redis and BullMQ
- Strict TypeScript, ESLint, Prettier, Vitest and GitHub Actions

Prisma 6 and NestJS 11 are deliberate compatible stable-major choices. Dependency versions are recorded in `pnpm-lock.yaml`; update through reviewed changes.

## Start locally

Install Node.js 24, pnpm 11.9 and Docker with its daemon running. From the repository root:

```sh
pnpm install
```

Copy `.env.example` to `.env`, and `apps/web/.env.example` to `apps/web/.env.local`. The example PostgreSQL credentials are strictly for local containers. On PowerShell:

```powershell
Copy-Item .env.example .env
Copy-Item apps/web/.env.example apps/web/.env.local
```

On macOS/Linux use `cp` for the same two files. Then:

```sh
pnpm infra:up
pnpm db:generate
pnpm db:deploy
pnpm dev
```

Open the web app at [localhost:3000](http://localhost:3000). The API prefix is [localhost:4000/api/v1](http://localhost:4000/api/v1/health/live). `pnpm dev` starts both applications through Turbo. PostgreSQL and Redis bind to loopback ports **54329** and **63799**, avoiding standard local database ports.

Public pages build and render without Clerk or supplier credentials. Protected screens explain the missing authentication setup. The API requires PostgreSQL and Redis at startup; requests for an unconfigured external integration return a named error.

To explore realistic hotel results without supplier credentials, start PostgreSQL
with `pnpm infra:up`, run `pnpm db:prepare:mock`, then `pnpm dev:mock` and open
[the hotel preview](http://localhost:3000/hotels). The preview needs PostgreSQL;
Redis is not used by its read-only API.
This explicitly starts a separate read-only API composition, using the same hotel routes
and public response contracts. The repeatable seed stores 57 fictional hotels across
Dubai, London, Antalya, Bali, Makkah and Madinah in dedicated PostgreSQL tables, with rates for all
six supported currencies. Opening `/hotels` or submitting an empty search shows all
57 hotels across two pages without requiring a destination, dates or guest details. Optional criteria
and filters narrow the catalogue. Filters, sorting and pagination run in the API;
selections are shareable in the URL. Demo prices, reviews and photos are labelled, and booking is
disabled. Mock mode is rejected in production. See [hotel preview and search](docs/hotel-preview.md).

## Repository map

```text
apps/web/src/
  app/                 route composition, layouts and access boundaries
  features/            search, details, checkout, booking, account and authentication
  components/          shared layout and shadcn/ui primitives
  services/api/        one HTTP client and typed domain endpoints
  config/, providers/  validated settings, session and query providers
apps/api/
  prisma/              normalized schema and checked-in migration
  src/modules/         business domains and isolated provider implementations
  src/common/          transport validation, errors, guards and response envelopes
  src/database/        Prisma lifecycle
  src/infrastructure/  Redis and health endpoints
  src/jobs/            database outbox and BullMQ delivery
packages/contracts/    shared Zod API schemas and inferred types
packages/typescript-config/
packages/eslint-config/
docker/                local PostgreSQL and Redis
docs/                  architecture, booking workflow and development guidance
```

No separate UI package or generic configuration package exists yet: there is one frontend, and server secrets must remain server-only.

## Frontend design and themes

The Best Holidays homepage opens with Flights + Hotel and Hotels searches above a panoramic beach banner. Beach escapes and City breaks link to holiday collections. Inspire me opens a worldwide gallery of 12 guides, including the Greek Islands, Dubai, Tokyo, New York and the Umrah destinations. The Flights link in the main navigation opens standalone air search. The two products share the selected destination, dates and rooms. The catalogue suggests countries, cities and specific hotels, and the package search accepts more than one UK departure airport. The separate planner also supports two-city itineraries. New browsers start in GBP and English (UK). The appearance menu supports light, dark, and system themes with a persistent browser preference. Semantic colors live centrally in `apps/web/src/styles/globals.css`; feature layouts use CSS Modules. See [theming and frontend design](docs/theming.md) for customization and [image sources](docs/image-sources.md) for logo and photography credits.

Destination cards are editorial guides. Saved destinations survive page reloads within the same browser tab. Hotel hearts use a separate authenticated, database-backed Saved hotels collection available across devices. The homepage hotel form accepts country, city and hotel names, with database-backed suggestions. Names ignore capitalization and accents; Turkey and Türkiye resolve to the same country. Opening `/hotels` or searching without dates browses real TBO hotel content without prices. With a destination and complete stay details, Hotels and Flights + Hotel check rates automatically. The site estimates the rate country from the visitor’s location and offers an optional correction under **Rates for…**. [Live search](docs/live-hotel-search.md) covers country detection and hotel photos. Only the backend supplies inventory, prices and booking outcomes.

`/destinations` offers a selection from the persisted destination directory and a
search for additional places; an empty directory does not substitute fictional
inventory. `/help` explains the real customer journey and links to My trips and
Saved hotels. Hotel details retain the full result search in their return links,
and room review provides a validated link back to the same hotel and criteria.
Adding dates on a hotel page keeps that hotel selected. Homepage inspiration opens
a matching live catalogue search; explicitly labelled demos remain under `/preview`
and their homepage entry points are hidden in production.

## Frontend-only booking UI demo

Open `/preview/hotels` for the reference-inspired destination and guest dropdowns,
hotel room selection, and extras/passengers/payment screens. This separate demo
uses local fixtures and photos and runs with just `pnpm --filter @hotel/web dev`.
It never creates bookings or processes payments. See [the UI preview guide](docs/ui-booking-preview.md).
The homepage and hotel results share both product tabs. Flights + Hotel opens
`/holidays` with the selected airports, stay and room occupants. Live searches
show catalogue hotels, hotel rates for complete stays, and separate airline fare
searches. Opening **View deal** or the return flights panel automatically lists
return itineraries across the selected departure airports for the hotel and stay.
Travellers can compare airports, dates and times, review the fare, or prepare a package enquiry. The
mock environment shows labelled sample package prices for supported routes. For whole packages sourced from TBO, signed-in customers review and request the agency’s offers in `/account/packages`. Staff use `/admin/packages` to publish a verified portal quote, confirm the complete supplier reservation, issue travel documents and reconcile refunds. An account-matched collection setting enables post-confirmation checkout. [Package booking flow](docs/booking-flow.md#reselling-an-agency-quoted-tbo-package) · [Launch requirements](docs/launch-handover.md)

## Configuration and integration boundaries

The header currency and language selectors save browser preferences. Currency
changes request backend search prices in one of the six supported currencies.
Existing locale resources cover the original homepage, navigation, hotel search and
booking screens. New account/operations/integration copy is English where a
translation has not yet been added, with language attributes for clarity. Dates
and money use the selected locale; Arabic and Hebrew use right-to-left layouts.
Supplier and provider-hosted content follows their available languages. See
[selector behavior](docs/theming.md#currency-and-language-selectors).

Backend settings live in root `.env`; Next.js settings live in `apps/web/.env.local`. Both are ignored by Git. The two `.env.example` files document supported variables.

On this Windows checkout, run `.\Start-HotelApp.ps1` from a normal,
**non-Administrator PowerShell** to finish local setup. The launcher uses
[localhost:3001](http://localhost:3001) for this frontend and
[localhost:4001/api/v1](http://localhost:4001/api/v1/health/ready) for its API,
leaving port 3000 available for LedgerBook. It sets the matching frontend API URL
and API CORS origin for its child processes without changing your environment
files. Use `-WebPort 3002 -ApiPort 4002` to choose other ports. Both application
listeners bind to loopback, and occupied ports fail explicitly.

The launcher checks local dependencies, builds the API, applies application
migrations, then starts the API and frontend. Add `-VerifyIntegrations` to also
apply dedicated test migrations, run integration tests and supplier read-schema
verification, and synchronize destinations when supplier reads are configured.
Add `-EnableTboReads` to verify the supplied account, synchronize its directory,
and enable hotel reads for the launched processes only. Verification must succeed
before reads are enabled; `.env` and booking/payment gates remain unchanged.
Stop the existing API and frontend, then run in normal PowerShell:

```powershell
.\Start-HotelApp.ps1 -EnableTboReads
```

Then open [localhost:3001/hotels](http://localhost:3001/hotels). Next.js permits
one development process per checkout even when ports differ. The launcher reuses
the generated Prisma client when its schema and version already match.
Browse reads the persisted catalogue. Enable the verified durable catalogue worker
to perform its initial account-wide import and subsequent 15-day refreshes; loading
all hotels is background work and does not run inside a visitor request. Existing
published content remains readable during updates or failures. See
[catalogue worker operations](docs/catalogue-sync.md).
Local startup does not require supplier connectivity or credentials when reads
are disabled. It stops on failed checks, never resets a database, and preserves
the configured supplier read gate. It makes no administrator or Windows
security-policy changes. A `WSAEACCES/10013` socket error means the command runner
denies local network access; run the launcher in an ordinary PowerShell outside
that runner. Changing HTTP, CORS, or browser certificate settings cannot fix that
process restriction. Docker Desktop must be able to start for Redis.
PostgreSQL refuses elevated execution; the launcher checks this before setup.
Setup stages are recorded in `test-results/local-run-*/setup-status.log` so a
failed run can be diagnosed even before the application processes start.

- **Clerk:** set the backend verification secret (or JWT public key), frontend publishable key and frontend server secret. Set explicit authorized frontend origins. Internal users are provisioned after session verification. Admin rights come from the database role, never editable profile fields.
- **TBO:** the v2.1 read, booking, lookup and cancellation adapters are implemented behind separate feature gates. The backend validates identities/currency, preserves policies and supplements, and enforces selling floors. Verify the account contract and supplier certification before enabling `TBO_READS_ENABLED`, `TBO_BOOKINGS_ENABLED` or `TBO_CANCELLATIONS_ENABLED`; synthetic fixtures do not certify them. Read the [API reference](apps/api/src/modules/tbo/API_REFERENCE.md) and [integration notes](apps/api/src/modules/tbo/INTEGRATION.md).
- **Catalogue:** `TBO_CATALOG_SYNC_ENABLED=true` starts an initial full account-visible import and a persisted 15-day cadence. PostgreSQL tasks/checkpoints, fenced leases, quota pacing and admin recovery survive restarts. Optional detail hydration and verified-completeness deactivation are separately gated. Importing all static content does **not** import every possible rate.
- **Direct PayPal Business:** See the [payment flow, staging setup and launch plan](docs/paypal-checkout.md) for flight payments, historical PayPal orders and separate TBO agency credit settlement.
- **Payments:** `PAYMENT_PROVIDER=disabled` is the default; `stripe` enables the implemented hosted adapter after configuration and booking/job readiness. Hotel checkout takes customers through Extras, Passengers and Payment. Customers review room terms, enter each passenger and pay the full hotel price by card on Stripe Checkout. PayPal and both deposit plans are shown as unavailable. The agency settles separately with TBO using `Limit` by default, or an approved `NewCard` or `SavedCard` setup. [Hotel payment flow](docs/payment-api.md#hotel-checkout-and-agency-settlement) · [Interactive field guide](docs/tbo-api/index.html#funding) · [PDF](docs/tbo-api/TBO-API.pdf)
- **Jobs and email:** `JOBS_ENABLED=false` defaults financial outbox workers off. When enabled, workers fulfill/reconcile bookings, process reviewed cancellations/refunds and deliver separate receipts/confirmations through Resend. For an anonymized simulator or a verified live sender, see [Resend setup and email preferences](docs/booking-flow.md#resend-setup-and-email-preferences). Admins can queue deals from the dashboard. Travellers manage trip reminders and separately opt into deals and unfinished checkout emails in Account.
- **Location search** works without a Google key. It combines the imported hotel catalogue with worldwide GeoNames places, monthly climate, local photography and published UK departure suggestions. A server-only Google Places key adds optional predictions. A property outside the supplier catalogue can be requested by name. [Location sources](docs/location-data.md) · [Departure coverage](docs/booking-flow.md#departure-suggestions)
- **Prices:** live stay-specific availability has a short 30-second result cache, opaque rate references last up to 15 minutes, and quotes default to five minutes. Rechecks occur before acceptance and after payment. Integer minor-unit prices and accepted snapshots remain backend-owned; no implicit currency conversion exists.

See [architecture](docs/architecture.md), [customer booking and recovery](docs/booking-flow.md),
[live hotel search](docs/live-hotel-search.md) and [development/configuration](docs/development.md).

On 26 November 2026 the agency’s hotel staging account passed catalogue, hotel details, availability and PreBook verification in Dubai and Makkah. The tested stays returned USD rates. Production prices, currency terms and booking certification require confirmation from TBO. Store supplier credentials in the ignored backend environment or deployment secret store. Run `pnpm --filter @hotel/api tbo:verify` to repeat the read-only sample verification. [Staging storefront and setup](docs/launch-handover.md#provide-these-inputs-when-ready)

## Customer and operator flows

- Sign up/sign in with Clerk and return to the requested checkout or save action.
- Save real hotels to an owned collection, review your profile and browse paginated trips by current, upcoming, past or cancelled status.
- Search live availability, review complete rechecked terms/property charges, accept a quote, supply guests and continue to eligible hosted payment methods.
- Follow payment and hotel confirmation separately; download eligible printable receipts/vouchers, inspect actual refund history and request cancellation with an explicit verified penalty-acceptance step.
- Receive separate payment, supplier-confirmation, cancellation and completed-refund messages through durable delivery records.
- Use internal ADMIN operations to inspect catalogue progress, pending/exhausted work, reconciliation/refunds and verified cancellation quotes. Retry the original durable operation without recreating external effects.

The dedicated `/preview` UI and `HOTEL_DATA_MODE=mock` remain labelled development
experiences. They do not create real bookings or account-backed favorites.

## Before enabling sales

Repository checks establish code behavior, not a guarantee that every vulnerability
has been found or that an external account is certified. Complete the dedicated
transactional tests and approved provider sandbox journeys, including changed
rates/terms, delayed/duplicate webhooks, unknown supplier outcomes, cancellation,
partial refunds and email bounces. Verify TBO coverage/completeness and quotas,
merchant methods, sender DNS/delivery, production Clerk domains, TLS/CSP, secrets,
backups/restores, monitoring, distributed rate limits and support recovery.
Publish applicable customer terms/privacy notices and define personal-data
retention/access/deletion before launch. Google indexing/ranking is a separate
operational outcome and is not guaranteed by sitemap/SSR support.

## Commands

| Command                             | Purpose                                                                                                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                          | Generate Prisma and shared contracts, then run web and API                                                                          |
| `pnpm dev:mock`                     | Run web plus read-only hotel API backed by seeded PostgreSQL                                                                        |
| `pnpm build`                        | Build shared contracts, API and web                                                                                                 |
| `pnpm lint` / `pnpm lint:fix`       | Check/fix ESLint rules and import order                                                                                             |
| `pnpm typecheck`                    | Validate strict application and contract types                                                                                      |
| `pnpm test`                         | Run meaningful unit/contract/frontend tests without live services                                                                   |
| `pnpm test:integration`             | Run transactional PostgreSQL tests on `TEST_DATABASE_URL`                                                                           |
| `pnpm test:providers`                | Run TBO, Stripe and email HTTP simulations plus the authenticated booking, cancellation and refund journey on the test database |
| `pnpm test:e2e`                     | Check real hotel browsing/search in an installed browser; see [setup](docs/live-hotel-search.md#repeatable-live-browser-acceptance) |
| `pnpm format` / `pnpm format:check` | Write/check formatting                                                                                                              |
| `pnpm db:generate`                  | Regenerate Prisma Client                                                                                                            |
| `pnpm db:migrate`                   | Create a development migration after schema edits                                                                                   |
| `pnpm db:deploy`                    | Apply checked-in migrations                                                                                                         |
| `pnpm db:prepare:mock`              | Generate clients, build contracts, migrate and seed local preview                                                                   |
| `pnpm db:seed:mock`                 | Repeat the local preview seed without duplicating records                                                                           |
| `pnpm db:studio`                    | Open Prisma Studio                                                                                                                  |
| `pnpm infra:up` / `pnpm infra:down` | Start/stop local infrastructure; preserve data volumes                                                                              |

For integration tests, the Compose initialization creates a separate `hotel_platform_test` database. Apply migrations to it and run:

```sh
pnpm --filter @hotel/api db:test:deploy
pnpm test:integration
```

Tests create uniquely identified fixtures and clean up only their records. They refuse to run unless an explicit test database URL is supplied. If using existing PostgreSQL volumes from another setup, create the dedicated test database separately.

Before submitting a change, run `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build`. For financial workflows, also run integration tests. See [development guidance](docs/development.md), [architecture](docs/architecture.md), [booking workflow](docs/booking-flow.md), and [agent rules](AGENTS.md).
