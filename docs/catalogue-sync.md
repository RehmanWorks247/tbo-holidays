# Durable hotel catalogue synchronization

The complete account-visible static catalogue is imported through `CountryList`,
`CityList`, and city-scoped `TBOHotelCodeList`. It contains normalized hotel
content, not prices, availability or supplier booking tokens. Availability remains
a live, stay-specific Search followed by PreBook before accepting a quote.

## Schedule and recovery

After migrations and account read verification, enable `TBO_READS_ENABLED` and
`TBO_CATALOG_SYNC_ENABLED`. The first run is due immediately. PostgreSQL stores
the schedule, a unique run for each scheduled time, and every directory, country,
city and optional hotel-detail task. Subsequent runs use a 15-day interval from
the persisted schedule anchor, not twice-monthly calendar cron. Missed slots
after downtime are collapsed into one catch-up run. An unfinished or failed run
blocks creation of a newer run until it completes or is repaired.

The API's lightweight polling timer claims durable work. It is safe to run
multiple replicas: a PostgreSQL schedule-row lock enforces shared task concurrency
and dispatch pacing. `TBO_CATALOG_SYNC_CONCURRENCY` defaults to two (maximum three)
and `TBO_CATALOG_SYNC_REQUESTS_PER_SECOND` defaults to two. Set these to the
account's approved supplier quota. These limits cover catalogue synchronization;
budget live availability traffic separately at the supplier/client boundary.

Each claim performs one supplier request with internal read retries disabled and
a 60-second deadline. The claim has a 120-second lease. Content changes, child
tasks and the successful checkpoint commit together; a lease token fences a late
worker after another process has reclaimed its task. Failed transient reads use
durable exponential backoff, up to six claims. Authentication failures stop the
run for inspection. An invalid city or property stays failed while independent
destinations continue. A run with any failed task cannot publish a successful
checkpoint or deactivate unseen records. Worker crashes leave leases that another
replica can recover. External calls never execute inside database transactions.

Country, city and hotel identities, duplicate codes and normalized content are
validated before publication. Upserts use batches of 200 records. Previously
published content remains readable during a running or failed import. A failed
task never deactivates earlier records.

## Completeness and detail content

When a city response contains a hotel code without a name, the durable worker
records every city that listed that code and schedules one name check per code
per run. At its next paced claim it first looks for a previously published
name. If needed, it requests `HotelDetails` and verifies the returned identity
before publishing the property. A matching detail row with an empty name
completes the check with the `NO_NAME` outcome. TBO sometimes supplies the
string `0` in the missing city field on these unnamed details. The admin status reports
these codes under `run.unavailableHotelNames`. A later city can still supply
the name and make the property searchable in each observed city. Network
failures and inconsistent responses follow the worker’s normal failure path.

Some properties return a full country name in TBO's `CountryCode` field.
The importer recognizes a name when it matches the scoped `CountryList`
entry for the requested city. Property detail reads use the directory entry
for the detail's own city. Both paths publish the verified two-letter code.

A city list can contain a property whose own city or country contradicts the
requested destination. The worker publishes the valid hotels from that response
and queues a paced `LOCATION` check for the disputed property. It verifies
the exact hotel code from `HotelDetails` and checks its reported city and
country against the scoped TBO directory. A property can be published in the
city the detail confirms. The worker records any unconfirmed source cities in
`TboCatalogSyncTask.unresolvedCityIds`; the admin status reports the number
of affected checks in `run.unverifiedHotelLocations`. These checks complete as
`UNVERIFIED_CITY` and preserve earlier verified memberships. An import with
unresolved locations skips the optional removal of unseen records.

TBO's supplied guide does not settle account-specific pagination or complete
response guarantees. Therefore `TBO_CATALOG_COMPLETE_RESPONSE_VERIFIED` defaults
to false: imports update/add content but retain unseen records. Enable this flag
only after the account's country/city/hotel responses have been verified complete.
Then unseen records become inactive only after every task in the full run has
succeeded. Records are not deleted; favorites and immutable booking snapshots
remain intact. An empty global country directory is rejected.

One-off directory and city refreshes upsert the identities the supplier actually
returned. They retain previously published cities and hotels on a partial or empty
response, including when an operator requests a forced refresh. An on-demand city refresh
checks list-location discrepancies against single-property details before publishing
corrections in the requested city. Earlier cross-country ownership is preserved. City summaries
retain stored photos and facilities when the list response contains none. Detail
updates can replace or explicitly clear those lists; omitted fields preserve the
published content. A detail with a missing name may reuse a previously published name
after validating the exact property code, city and country supplied in the response.

`TBO_CATALOG_SYNC_DETAILS_ENABLED` defaults to false. When verified and enabled,
each imported hotel gets one `HotelDetails` task. The plural `Hotelcodes` field
does not establish batch support; the worker sends one hotel code and requires
exactly that identity in the response. Detail responses are normalized and stored
without raw payloads. The adapter does not request unsupported room-detail fields.
Without this option, city-list static content is still persisted and individual
detail views retain their existing detail enrichment behavior.

Browse and suggestion requests read the database without triggering a worldwide
import. Their stored content remains accessible when supplier reads are disabled.
If hotel detail enrichment encounters a supplier outage, the public detail route
can serve the active hotel's saved static description without extending its
refresh timestamp. Availability and prices still require a dated supplier search.
Catalogue `syncing` reflects the latest durable run. With synchronization enabled,
dated searches resolve hotels from the database, then request live rates. Public
`GET /api/v1/hotels/seo-index?page=1&pageSize=5000` exposes only active hotel IDs,
update timestamps and a count for sitemap generation; it never calls the supplier.

### Properties listed under multiple destinations

TBO can return the same hotel code for nearby search destinations. A property
has one account-scoped identity and one canonical city for its display details.
Each city that lists the property has its own membership record. Browsing and
dated search find the same hotel in either city. A country search returns it
once. A contradictory country relationship fails validation. A verified
complete refresh retires missing memberships and moves the canonical city to
a remaining listing if its original listing disappeared.

## Operator endpoints

From the backend host, run `pnpm --filter @hotel/api catalog:sync --status`
to inspect the active account. After correcting a failure, run
`pnpm --filter @hotel/api catalog:sync --retry-failed` to resume just the failed
tasks on the same run. The CLI uses local server credentials and records the
repair in the audit log. A progress count includes only committed tasks.

The staging service returns HTTP 200 and its own status 500 with the exact
message `No Destination City List found.` for countries without destinations.
For a city without hotels it uses `No Hotels Found`. An absent or empty result
array is required for either response to count as an empty directory.

- `GET /api/v1/admin/catalog-sync` returns feature gates, next scheduled time,
  last successful completion, latest run status and task counts.
- `POST /api/v1/admin/catalog-sync/retry` with `{}` resets failed tasks on the
  same failed run and writes an audit record for the authenticated administrator.
  Both routes require the internal ADMIN role. Retry does not enable credentials,
  create an extra run or bypass response validation.

Alert on a failed run, an overdue last-success timestamp, growing failed tasks,
lease expiry and supplier quota errors. Inspect safe error codes before retrying.
The job uses PostgreSQL as its durable work ledger and is independently gated from
the financial BullMQ outbox. All configured API/worker processes must have access
to the same PostgreSQL database. No production supplier calls are needed to run
the dedicated database tests in `tbo-catalog-sync.integration.test.ts`.

Legacy `catalog:sync` remains an explicit operator command for targeted
development/verification imports. It is not the recurring worldwide scheduler;
do not run it concurrently with a production full sync. Production operation uses
the durable worker and the status/retry endpoints above.
