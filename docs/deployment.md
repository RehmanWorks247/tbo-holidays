# Deploy the storefront

The root Dockerfile builds three independently runnable Linux images. The API contains the NestJS server, its production dependencies and a Prisma client generated for the target image. The web image runs the Next.js standalone server and includes the public hotel photography. The migration job applies the checked-in PostgreSQL migrations with the same Prisma version as the API.

## Build the release

Run from the repository root with Docker BuildKit. Set the public URLs and the Clerk **publishable** key for the target environment. The public API URL includes `/api/v1`. Use the same immutable release tag for all three images.

```sh
export RELEASE_TAG=release-1
export NEXT_PUBLIC_API_URL=https://api.example.com/api/v1
export NEXT_PUBLIC_SITE_URL=https://www.example.com

docker build --target migrate -t "omra-migrate:$RELEASE_TAG" .
docker build --target api -t "omra-api:$RELEASE_TAG" .
docker build --target web -t "omra-web:$RELEASE_TAG" \
  --build-arg NEXT_PUBLIC_API_URL \
  --build-arg NEXT_PUBLIC_SITE_URL \
  --build-arg NEXT_PUBLIC_HOTEL_SUPPLIER_ENVIRONMENT \
  --build-arg NEXT_PUBLIC_HOTEL_RATE_CURRENCY \
  --build-arg NEXT_PUBLIC_HOTEL_STAGING_CHECKOUT \
  --build-arg NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY .
```

Export `NEXT_PUBLIC_HOTEL_SUPPLIER_ENVIRONMENT=staging` when the API uses
the TBO staging account and `NEXT_PUBLIC_HOTEL_RATE_CURRENCY` for its
verified sale currency. Set `NEXT_PUBLIC_HOTEL_STAGING_CHECKOUT=true` on a
staging build to let signed-in testers review room prices and proceed to
the configured test checkout. The default staging experience offers browsing
and availability. Rebuild the web image after changing these public values.

An empty Clerk publishable key supports browsing with the account controls disabled. For a customer launch, supply the live instance's publishable key when building the web image. Changing a public build setting requires a new web image. The build installs the pinned pnpm version and exact dependencies from the workspace lockfile. The Docker context admits application source, public image assets, migrations and build manifests. Runtime credentials come from the host's secret manager.

## Run the services

Provide PostgreSQL and Redis on addresses reachable by the API. Both application containers run as the `node` user. Put a TLS terminator in front of the web and API services, route to ports 3000 and 4000 respectively, and allow the API to contact enabled providers. Keep the Next.js cache directory writable when using a read-only container filesystem.

| Deployment unit | Required configuration                                                                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migration job   | `DATABASE_URL` for the target database, with schema migration permissions.                                                                                                                                                            |
| API             | `DATABASE_URL`, `REDIS_URL`, the canonical HTTPS `WEB_ORIGIN`, matching `CLERK_AUTHORIZED_PARTIES` and a production Clerk verification secret or public JWT key. The root environment example documents provider and worker switches. |
| Web             | `CLERK_SECRET_KEY` for the same Clerk instance when authentication is enabled. Set `API_INTERNAL_URL` to a server-reachable API URL including `/api/v1`. The browser uses the public URL supplied at build time.                      |

Run the single migration job to successful completion before rolling out the API, then start the web service. Keep secret-manager exports outside the checkout. Example commands below assume a pre-existing `omra-app` network with managed database and Redis endpoints reachable from it. Publish the loopback ports through the host's TLS reverse proxy or use equivalent internal service routing on a container host.

```sh
docker run --rm --network omra-app \
  --env-file /run/secrets/omra-migration.env "omra-migrate:$RELEASE_TAG"

docker run -d --name omra-api --network omra-app --restart unless-stopped \
  --env-file /run/secrets/omra-api.env \
  -p 127.0.0.1:4000:4000 "omra-api:$RELEASE_TAG"

docker run -d --name omra-web --network omra-app --restart unless-stopped \
  --env-file /run/secrets/omra-web.env \
  -e API_INTERNAL_URL=http://omra-api:4000/api/v1 \
  -p 127.0.0.1:3000:3000 "omra-web:$RELEASE_TAG"
```

Probe the API at `/api/v1/health/live` and `/api/v1/health/ready`. Readiness checks PostgreSQL and Redis. Probe the web service at `/`. Check `/hotels`, public static assets, the HTTPS canonical URL and a signed-in account on the target domain. Set `TRUSTED_PROXY_HOPS` to the verified proxy count if the deployment requires it. Keep provider mutation gates at their defaults until their production credentials and account-specific acceptance tests are complete.

Keep database backups and recovery checkpoints outside the images. Deploy migrations once per release and check compatibility with the previous API before choosing an image rollback. A database rollback requires its own reviewed recovery procedure.

## Configure and verify the booking products

Build the storefront for the intended account environment and use the matching Clerk instance on the API. Configure server secrets on the host. The hotel agency, Air agency, customer payment gateway and email provider use separate accounts.

1. Run `pnpm launch:check --all --require-inputs` with the target settings available to the process. A successful input check establishes that settings are present. Confirm merchant approval, supplier certification and ownership of the sender domain with each provider.
2. Register the selected payment webhook at the API origin under `/api/v1/payments/webhooks/stripe` or follow the [PayPal Business webhook setup](paypal-checkout.md) and the delivery webhook at `/api/v1/notifications/webhooks/resend`. Use each provider's signing secret. The API verifies signed events, and the worker handles the payment, supplier confirmation and email as separate steps.
3. Complete the hotel and Air staging checks with `TBO_SUPPLIER_ENVIRONMENT=staging`, `TBO_AIR_ENVIRONMENT=staging` and a test merchant account. Use the separate production profiles, assigned endpoints, approved egress IP, live merchant key and production databases once the respective supplier has approved the account. [Hotel checks](launch-handover.md) · [Flight checks](tbo-air-staging.md)
4. Exercise one agreed pilot sale per approved product, match the customer charge to the merchant payout and supplier debit, open the email and travel documents, and verify the cancellation and refund outcomes. Monitor reconciliation work, failed deliveries and customer requests in the staff dashboard.

### TBO package agency setup

Set `TBO_PACKAGE_AGENCY_ID` to the issuing agency’s TBO account identifier. Package staff can then publish verified portal offers and record reservation outcomes. Set `TBO_PACKAGE_STRIPE_ACCOUNT_ID` to the approved merchant account. After verifying the terms of collection and settlement and completing a provider sandbox pilot, enable `TBO_PACKAGE_PAYMENTS_ENABLED` for that account. Package financial jobs need Stripe, Resend and the worker, alongside the correct staging or production supplier profile. Register the same signed webhook used by standalone bookings. Supply the matching Clerk backend secret so the initial package offer can reach the owner’s verified primary email. Subsequent booking and document updates go to the contact supplied when accepting the offer.

Include the private travel documents stored in PostgreSQL in the host’s encrypted backups, restore test and retention arrangements. Staff should issue supplier-provided traveller copies, confirm the passenger and itinerary, and verify any necessary cancellation directly in the TBO portal. Link the team to the staff dashboard for payment reconciliation and undelivered mail. The public temporary sample has a separate fixture database and no account endpoints.

## Local release verification

On 8 December 2026, the web, API and migration images built for Linux ARM64. A fresh, isolated Docker network with PostgreSQL and Redis applied 25 migrations to an empty database. The API readiness endpoint returned 200. Package offers, saved holidays and staff operations required authentication. The production web image served the homepage, hotel and flight search, holidays and the airport directory. All external booking, payment and email providers were disabled for this deployment check.

Set the storefront’s canonical HTTPS origin at build and runtime, and preserve the public hostname at the TLS proxy. The web middleware uses the configured public origin for Clerk sign-in redirects and the return to a private booking, even when Next.js listens over HTTP on an internal port.

On 25 November 2026 all three targets built with Docker BuildKit for Linux ARM64. The smoke deployment used a private container network, fresh PostgreSQL 17 and Redis 7 instances, a temporary verification public key and disabled supplier/payment/email providers.

- The migration image applied all five migrations to an empty database. A second run reported no pending migrations.
- The API returned HTTP 200 from the dependency-readiness probe and HTTP 401 from the bookings endpoint without a session.
- The standalone web image served the homepage, server-rendered hotel catalogue, holiday collections, branded SVG, a production JavaScript chunk, robots and the hotel sitemap. The sitemap included the configured HTTPS hostname and fetched the catalogue through the runtime API address. Setting a hosted newsletter signup URL at startup exposed the link in the footer.
- Both running services used UID 1000. An exported Docker build context contained only the allowlisted inputs.

These checks cover container assembly, migrations, process startup and basic HTTP routing. Live identity, supplier certification, customer payment, email delivery and public DNS/TLS each require target-environment verification.

## Vercel team preview

Use a dedicated Vercel project with deployment protection. Check that the
project already supports Preview deployments. [Vercel assigns the first
deployment of a new project to Production](https://vercel.com/docs/domains/working-with-domains/deploying-and-redirecting).
The CLI can reject an explicit Preview deploy to an empty project. Keep the
storefront export on the Preview target at all times.

Build a clean web
directory from the current working tree with Node 24 and pnpm. The export
contains the storefront, public assets, compiled API contracts and airport
data. It excludes local environment files, the database, supplier adapters,
test results and the NestJS API.

```sh
preview_dir="$(node scripts/prepare-vercel-preview.mjs)"
cd "$preview_dir"
vercel link --project tbo-holidays-staging
```

The [shopping gateway](staging-api.md) must be running at a reachable HTTPS
origin. Set these variables **only for Preview** in the linked project.
Keep Vercel's automatic system environment variables enabled. The web app
uses `VERCEL_URL` for the preview origin and rejects a production build of
this export. No Clerk, supplier, database or payment credentials belong here.

| Variable                                 | Preview value                                               |
| ---------------------------------------- | ----------------------------------------------------------- |
| `NEXT_PUBLIC_API_URL`                    | `/api/v1`                                                   |
| `NEXT_PUBLIC_HOTEL_SUPPLIER_ENVIRONMENT` | `staging`                                                   |
| `NEXT_PUBLIC_HOTEL_STAGING_CHECKOUT`     | `false`                                                     |
| `NEXT_PUBLIC_HOTEL_RATE_CURRENCY`        | Verified supplier currency, e.g. `GBP`                      |
| `API_INTERNAL_URL`                       | Server-only HTTPS gateway URL ending in `/api/v1`           |
| `STAGING_GATEWAY_KEY`                    | Sensitive, server-only gateway key shared with the API host |

```sh
vercel deploy --environment preview
vercel inspect <deployment-url>
```

Verify the deployment is **Ready** with a **Preview** target. Check the
homepage, airport list, a live hotel preview, room totals and flight search
before sharing the protected link with teammates. No production domains or
aliases are needed. A temporary gateway requires the API host to stay awake.
For persistent staging use a stable HTTPS gateway and an egress address
approved by the suppliers. Redeploy after changing the gateway URL or key.

Vercel supplies the visitor's country for hotel rate requests. Flight
searches forward the validated visitor address through the authenticated
gateway. The agency IP used for Air authentication belongs to the API host.
See [the gateway configuration](staging-api.md#https-tunnel).

The shopping preview stores a shortlist of hotel IDs and recently viewed
searches for the current tab. It has no authenticated account access,
supplier mutations, guest submission or payment collection. Opening a saved
stay requests current availability with the visitor's current rate country.
The browser never receives the gateway key. The gateway strips authorization
headers and cookies, accepts only shopping routes and validates supplier
results against the public contracts. See [browser checks](../apps/web/e2e/README.md#tbo-staging-hotel-rates)
and run the launcher checks after building the API and contracts.

```sh
node --test scripts/start-staging-api.test.mjs scripts/staging-gateway.test.mjs
```
