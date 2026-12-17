# Running the staging search API

Use this launcher for a temporary team preview. It runs the API on
`127.0.0.1:4126` and a key-protected shopping gateway on `127.0.0.1:4127`.
Only the gateway should receive tunnel traffic. It accepts catalogue, hotel
and flight searches, place lookups and combined price estimates. The API
can cache search results and refresh requested hotel content. It disables
payments, bookings, cancellations, releases, refunds, email, background jobs
and scheduled catalogue sync.

## Prepare the host

Use Node 24, the repository's pnpm version, an existing migrated local staging
database with its hotel catalogue, and local Redis. From the repository root,
build the application before starting it.

```sh
pnpm db:generate
pnpm --filter @hotel/contracts build
pnpm --filter @hotel/api build
```

Supply these settings through a private environment file outside the checkout
or your process manager. Keep all credentials out of commands, logs and source.

- `DATABASE_URL` and `REDIS_URL` must point to loopback staging services.
- Set both `TBO_SUPPLIER_ENVIRONMENT` and `TBO_AIR_ENVIRONMENT` to `staging`.
  Set `TBO_READS_ENABLED=true` and `TBO_AIR_READS_ENABLED=true` for verified
  staging accounts. Production profiles and Air endpoint overrides are rejected.
- Provide `TBO_USERNAME`, `TBO_PASSWORD`, and the account's assigned
  `TBO_BASE_URL`. The optional `TBO_CATALOG_BASE_URL` must match the URL used
  to populate the local catalogue. Both URLs must use HTTPS on
  `api.tbotechnology.in` with the assigned `/HotelAPI` or
  `/TBOHolidays_HotelAPI` path.
- Provide `TBO_AIR_USERNAME`, `TBO_AIR_PASSWORD` and the API host's
  supplier-authorized public IPv4 address in `TBO_AIR_SERVER_IP`.
- Provide `STAGING_GATEWAY_KEY` through the environment. Generate 32 random
  bytes in a secret manager, encoded as hexadecimal or unpadded base64url.
  Use the same key in the preview's server environment. Never put it in
  browser code or a URL.

## Start and stop

With the settings already exported, run the following from the repository root.

```sh
node scripts/start-staging-api.mjs
```

For a private environment file, use
`node --env-file=/path/to/staging.env scripts/start-staging-api.mjs`.
Wait for `Staging gateway ready on http://127.0.0.1:4127`. If startup fails,
check the settings, dependencies, builds and availability of both ports. The
launcher refuses additional dotenv files in `apps/` and `apps/api/dist/` to
keep the child isolated. It leaves existing processes untouched if a port
is busy.

## Temporary team link on one host

When the storefront and API run on the same machine, expose only a
password-protected HTTPS storefront. Keep the gateway and the storefront
server bound to loopback. A separate public API tunnel is unnecessary.
Use the web export and public staging values in the
[deployment guide](deployment.md#vercel-team-preview). Set
`VERCEL_ENV=preview` for the export guard and robots policy, leave
`VERCEL` unset, and supply these overrides at build and runtime.

- Set `NEXT_PUBLIC_SITE_URL` to the temporary HTTPS storefront origin.
- Set `STAGING_CLOUDFLARE_TUNNEL=true` and
  `API_INTERNAL_URL=http://127.0.0.1:4127/api/v1` on the server.
- Supply the same private `STAGING_GATEWAY_KEY` to the web server and gateway.

Point Cloudflare at an authenticated reverse proxy in front of the storefront.
Require the exact external host and HTTPS scheme, restrict POST requests to
same-origin JSON under `/api/v1/`, and rebuild the upstream headers. Drop
credentials, cookies and client-supplied forwarding headers. Pass through
Cloudflare's country, and send the validated `CF-Connecting-IP` to the web
server on flight searches only. Reject access after the agreed test window.
The local gateway address is unavailable on Vercel. Verify that a signed-out
request receives HTTP 401 and that a signed-in request to
`/api/v1/bookings` receives HTTP 404.

The host must remain connected and awake. Stop the storefront tunnel when
testing ends. Keep the credentials outside version control.

## HTTPS tunnel

For a remotely hosted web preview, in a separate terminal without supplier credentials, start a temporary
Cloudflare tunnel to the gateway.

```sh
cloudflared tunnel --url http://127.0.0.1:4127
```

Use the generated HTTPS origin followed by `/api/v1` as the preview server's
API base. Requests to shopping routes without the server's `x-staging-key`
header should return 403. Keep both processes and the local services running
while the team tests. Restarting a temporary tunnel typically produces a new
URL. Update the preview API base when it changes.

For `POST /api/v1/flights/search`, the preview server sends a single
platform-verified IPv4 or IPv6 address in `x-staging-visitor-ip`. The server
must replace any browser-supplied value. The gateway rejects malformed or
duplicate addresses, discards incoming forwarding headers and sets
`X-Forwarded-For` only on the flight search hop. The loopback API trusts
one proxy and uses that address for TBO Search's `EndUserIp`. Local requests
without this private header use loopback. Agency authentication continues
to use the API host's `TBO_AIR_SERVER_IP`.

Stop the tunnel first, then press Ctrl+C in the launcher terminal. The
launcher closes the gateway and terminates its own API child. A stopped or
sleeping host makes searches unavailable.
