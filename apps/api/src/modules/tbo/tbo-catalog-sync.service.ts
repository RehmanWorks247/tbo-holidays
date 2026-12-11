import { randomUUID } from 'node:crypto';

import { catalogSyncStatusSchema, type Hotel, hotelSchema } from '@hotel/contracts';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type TboCatalogSyncTask } from '@prisma/client';
import type { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import { tboCatalogResponseSchema, tboDetailsResponseSchema } from './dto/tbo.schemas';
import {
  catalogSearchText,
  tboCitiesResponseSchema,
  tboCountriesResponseSchema,
} from './dto/tbo-catalog.schemas';
import { mapCityCatalog, mapHotelDetails } from './mappers/tbo-hotel.mapper';
import { TboClient } from './tbo.client';
import { TboCatalogService } from './tbo-catalog.service';
import {
  linkNamesPublishedLater,
  publishRecoveredHotelName,
  publishReviewedHotelLocation,
  queueHotelContentChecks,
  readMissingHotelName,
} from './tbo-catalog-names';
import { saveCityHotels } from './tbo-city-hotels';

export const CATALOG_SYNC_INTERVAL_MS = 15 * 24 * 60 * 60 * 1000;
const LEASE_MS = 120_000;
const READ_TIMEOUT_MS = 60_000;
const WRITE_TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 6;
const BATCH_SIZE = 200;
type Transaction = Prisma.TransactionClient;
type Claim = TboCatalogSyncTask & { leaseToken: string };

function invalidResponse(): DomainError {
  return new DomainError(
    'INVALID_SUPPLIER_RESPONSE',
    'The supplier returned invalid hotel data.',
    502,
  );
}

function parse<T>(schema: z.ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload);
  if (!result.success) throw invalidResponse();
  return result.data;
}

function unique(values: string[]): void {
  if (new Set(values).size !== values.length) throw invalidResponse();
}

function json(hotel: Hotel): Prisma.InputJsonObject {
  return hotelSchema.parse(hotel) as Prisma.InputJsonObject;
}

/** Database-backed schedule and work checkpoints; the timer only wakes a claimant. */
@Injectable()
export class TboCatalogSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TboCatalogSyncService.name);
  private timer?: ReturnType<typeof setInterval>;
  private ticking = false;
  private stopping = false;
  private readonly active = new Set<Promise<void>>();

  constructor(
    private readonly database: DatabaseService,
    private readonly client: TboClient,
    private readonly config: ConfigService<Environment, true>,
    private readonly catalog: TboCatalogService,
  ) {}

  private enabled(): boolean {
    return (
      this.config.get('TBO_CATALOG_SYNC_ENABLED', { infer: true }) &&
      this.config.get('TBO_READS_ENABLED', { infer: true })
    );
  }

  onModuleInit(): void {
    if (!this.enabled()) return;
    const wake = () => {
      void this.tick().catch((error: unknown) => this.warn('catalog-sync-poll', error));
    };
    this.timer = setInterval(wake, 250);
    this.timer.unref();
    wake();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await Promise.allSettled([...this.active]);
  }

  async status() {
    const scope = this.catalog.scope;
    const [schedule, run] = await Promise.all([
      this.database.tboCatalogSyncSchedule.findUnique({ where: { scope } }),
      this.database.tboCatalogSyncRun.findFirst({
        where: { scope },
        orderBy: { scheduledFor: 'desc' },
      }),
    ]);
    const tasks = { pending: 0, running: 0, succeeded: 0, failed: 0 };
    let unavailableHotelNames = 0;
    let unverifiedHotelLocations = 0;
    if (run) {
      const counts = await this.database.tboCatalogSyncTask.groupBy({
        by: ['status'],
        where: { runId: run.id },
        _count: { _all: true },
      });
      for (const count of counts) {
        const key = count.status.toLowerCase();
        if (key === 'pending' || key === 'running' || key === 'succeeded' || key === 'failed')
          tasks[key] += count._count._all;
        if (key === 'location_review') tasks.succeeded += count._count._all;
        if (key === 'unverified_city') {
          tasks.succeeded += count._count._all;
          unverifiedHotelLocations = count._count._all;
        }
        if (key === 'no_name') {
          tasks.succeeded += count._count._all;
          unavailableHotelNames = count._count._all;
        }
      }
    }
    return catalogSyncStatusSchema.parse({
      enabled: this.config.get('TBO_CATALOG_SYNC_ENABLED', { infer: true }),
      readsEnabled: this.config.get('TBO_READS_ENABLED', { infer: true }),
      nextRunAt: schedule?.nextRunAt.toISOString() ?? null,
      lastSucceededAt: schedule?.lastSucceededAt?.toISOString() ?? null,
      run: run
        ? {
            id: run.id,
            status: run.status,
            scheduledFor: run.scheduledFor.toISOString(),
            startedAt: run.startedAt.toISOString(),
            completedAt: run.completedAt?.toISOString() ?? null,
            lastError: run.lastError,
            tasks,
            unavailableHotelNames,
            unverifiedHotelLocations,
          }
        : null,
    });
  }

  /** A server CLI repair has no dashboard user. In either case the retry is audited. */
  async retry(actorId: string | null) {
    if (!this.enabled())
      throw new DomainError(
        'CATALOG_SYNC_DISABLED',
        'Enable verified catalogue synchronization first.',
        503,
      );
    await this.database.$transaction(async (tx) => {
      await this.lockSchedule(tx);
      const run = await tx.tboCatalogSyncRun.findFirst({
        where: {
          scope: this.catalog.scope,
          status: { in: ['RUNNING', 'FAILED'] },
          tasks: { some: { status: 'FAILED' } },
        },
        orderBy: { scheduledFor: 'desc' },
      });
      if (!run)
        throw new DomainError(
          'CATALOG_SYNC_NOT_FAILED',
          'There are no failed catalogue tasks to resume.',
          409,
        );
      await tx.tboCatalogSyncTask.updateMany({
        where: { runId: run.id, status: 'FAILED' },
        data: { status: 'PENDING', attempts: 0, availableAt: new Date(), lastError: null },
      });
      await tx.tboCatalogSyncRun.update({
        where: { id: run.id },
        data: { status: 'RUNNING', completedAt: null, lastError: null },
      });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: 'CATALOG_SYNC_RETRIED',
          metadata: { runId: run.id, source: actorId ? 'admin' : 'server-cli' },
        },
      });
    });
    return this.status();
  }

  /** Exposed to the worker command and deterministic integration tests. */
  async tick(): Promise<void> {
    if (this.stopping || this.ticking || !this.enabled()) return;
    this.ticking = true;
    try {
      const claim = await this.claim();
      if (!claim) return;
      if (this.stopping) return;
      const work = this.execute(claim)
        .catch((error: unknown) => this.warn('catalog-sync-persist', error))
        .finally(() => this.active.delete(work));
      this.active.add(work);
    } finally {
      this.ticking = false;
    }
  }

  async drain(): Promise<void> {
    await Promise.all([...this.active]);
  }

  private async lockSchedule(tx: Transaction) {
    const scope = this.catalog.scope;
    const now = new Date();
    // The no-op update takes a row lock shared by every replica. It serializes
    // schedule creation, concurrency checks, pacing and terminal transitions.
    return tx.tboCatalogSyncSchedule.upsert({
      where: { scope },
      create: { scope, nextRunAt: now, nextDispatchAt: now },
      update: { updatedAt: now },
    });
  }

  private async claim(): Promise<Claim | null> {
    return this.database.$transaction(
      async (tx) => {
        const schedule = await this.lockSchedule(tx);
        const now = new Date();
        const scope = this.catalog.scope;
        let run = await tx.tboCatalogSyncRun.findFirst({
          where: { scope, status: { in: ['RUNNING', 'FAILED'] } },
          orderBy: { scheduledFor: 'asc' },
        });
        if (!run) {
          if (schedule.nextRunAt > now) return null;
          run = await tx.tboCatalogSyncRun.create({
            data: {
              scope,
              scheduledFor: schedule.nextRunAt,
              tasks: { create: { kind: 'DIRECTORY', targetId: 'all', availableAt: now } },
            },
          });
          // Advance from the persisted anchor, collapsing missed slots after downtime.
          const elapsed = now.getTime() - schedule.nextRunAt.getTime();
          const intervals = Math.floor(elapsed / CATALOG_SYNC_INTERVAL_MS) + 1;
          await tx.tboCatalogSyncSchedule.update({
            where: { scope },
            data: {
              nextRunAt: new Date(
                schedule.nextRunAt.getTime() + intervals * CATALOG_SYNC_INTERVAL_MS,
              ),
            },
          });
        }
        if (run.status === 'FAILED') return null;
        // A crashed process leaves a renewable task, not an untracked in-memory loop.
        await tx.tboCatalogSyncTask.updateMany({
          where: {
            runId: run.id,
            status: 'RUNNING',
            leaseExpiresAt: { lte: now },
            attempts: { lt: MAX_ATTEMPTS },
          },
          data: {
            status: 'PENDING',
            leaseToken: null,
            leaseExpiresAt: null,
            availableAt: now,
            lastError: 'CATALOG_LEASE_EXPIRED',
          },
        });
        const exhausted = await tx.tboCatalogSyncTask.updateMany({
          where: {
            runId: run.id,
            status: 'RUNNING',
            leaseExpiresAt: { lte: now },
            attempts: { gte: MAX_ATTEMPTS },
          },
          data: {
            status: 'FAILED',
            leaseToken: null,
            leaseExpiresAt: null,
            lastError: 'CATALOG_LEASE_EXPIRED',
          },
        });
        if (exhausted.count) {
          await tx.tboCatalogSyncRun.update({
            where: { id: run.id },
            data: { status: 'FAILED', lastError: 'CATALOG_LEASE_EXPIRED' },
          });
          return null;
        }
        if (schedule.nextDispatchAt > now) return null;
        const running = await tx.tboCatalogSyncTask.count({
          where: { runId: run.id, status: 'RUNNING' },
        });
        if (running >= this.config.get('TBO_CATALOG_SYNC_CONCURRENCY', { infer: true }))
          return null;
        const task = await tx.tboCatalogSyncTask.findFirst({
          where: { runId: run.id, status: 'PENDING', availableAt: { lte: now } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });
        if (!task) {
          if (running) return null;
          const delayed = await tx.tboCatalogSyncTask.findFirst({
            where: { runId: run.id, status: 'PENDING' },
            select: { id: true },
          });
          if (delayed) return null;
          const failed = await tx.tboCatalogSyncTask.findFirst({
            where: { runId: run.id, status: 'FAILED' },
            select: { lastError: true },
          });
          if (failed) {
            await tx.tboCatalogSyncRun.update({
              where: { id: run.id },
              data: { status: 'FAILED', lastError: failed.lastError },
            });
          } else {
            await this.completeRun(tx, run.id, now);
          }
          return null;
        }
        const leaseToken = randomUUID();
        const claimed = await tx.tboCatalogSyncTask.update({
          where: { id: task.id },
          data: {
            status: 'RUNNING',
            leaseToken,
            leaseExpiresAt: new Date(now.getTime() + LEASE_MS),
            attempts: { increment: 1 },
          },
        });
        await tx.tboCatalogSyncSchedule.update({
          where: { scope },
          data: {
            nextDispatchAt: new Date(
              now.getTime() +
                Math.ceil(
                  1000 / this.config.get('TBO_CATALOG_SYNC_REQUESTS_PER_SECOND', { infer: true }),
                ),
            ),
          },
        });
        return { ...claimed, leaseToken };
      },
      { timeout: WRITE_TIMEOUT_MS },
    );
  }

  private async completeRun(tx: Transaction, runId: string, now: Date): Promise<void> {
    const scope = this.catalog.scope;
    // New late-arriving ownership conflicts remain in the same paced run.
    if (!(await linkNamesPublishedLater(tx, scope, runId))) return;
    if (
      this.config.get('TBO_CATALOG_COMPLETE_RESPONSE_VERIFIED', { infer: true }) &&
      !(await tx.tboCatalogSyncTask.findFirst({
        where: { runId, status: 'UNVERIFIED_CITY' },
        select: { id: true },
      }))
    ) {
      // A failed/partial run never reaches this point. The explicit account gate
      // confirms these unpaginated responses describe the complete directory.
      // A disputed source cannot prove that last-known memberships have disappeared.
      const unseen = {
        scope,
        OR: [{ lastSeenSyncRunId: null }, { lastSeenSyncRunId: { not: runId } }],
      };
      await tx.tboHotelDestination.updateMany({ where: unseen, data: { active: false } });
      // If the canonical listing disappeared but the hotel is still listed in
      // another city, keep it accessible there and preserve the enriched content.
      await tx.$executeRaw`
        UPDATE "TboHotel" h SET "destinationId" = other.id,
          "content" = jsonb_set(h."content", '{city}', to_jsonb(other.name)), "updatedAt" = ${now}
        FROM (
          SELECT DISTINCT ON (m."hotelId") m."hotelId", d.id, d.name
          FROM "TboHotelDestination" m JOIN "TboDestination" d
            ON (d.scope, d.id) = (m.scope, m."destinationId")
          WHERE m.scope = ${scope} AND m.active AND m."lastSeenSyncRunId" = ${runId}::uuid
          ORDER BY m."hotelId", d.id
        ) other
        WHERE h.scope = ${scope} AND h.id = other."hotelId" AND h."destinationId" <> other.id
          AND NOT EXISTS (SELECT 1 FROM "TboHotelDestination" m WHERE m.scope = h.scope
            AND m."hotelId" = h.id AND m."destinationId" = h."destinationId" AND m.active)
      `;
      await tx.tboHotel.updateMany({ where: unseen, data: { active: false } });
      await tx.tboDestination.updateMany({ where: unseen, data: { active: false } });
      await tx.tboCountry.updateMany({ where: unseen, data: { active: false } });
    }
    await tx.tboCatalogSyncRun.update({
      where: { id: runId },
      data: { status: 'SUCCEEDED', completedAt: now, lastError: null },
    });
    await tx.tboCatalogSyncSchedule.update({ where: { scope }, data: { lastSucceededAt: now } });
  }

  private async execute(claim: Claim): Promise<void> {
    try {
      switch (claim.kind) {
        case 'DIRECTORY':
          await this.directory(claim);
          break;
        case 'COUNTRY':
          await this.country(claim);
          break;
        case 'CITY':
          await this.city(claim);
          break;
        case 'DETAIL':
          await this.details(claim);
          break;
        case 'LOCATION':
          await this.reviewLocation(claim);
          break;
        case 'NAME':
          await this.recoverName(claim);
          break;
        default:
          throw new DomainError('CATALOG_TASK_INVALID', 'Unsupported catalogue work item.', 500);
      }
    } catch (error: unknown) {
      await this.fail(claim, error);
    }
  }

  private read(operation: Parameters<TboClient['read']>[0], body: Record<string, unknown>) {
    // All retries are new durable claims subject to shared pacing and backoff.
    return this.client.read(operation, body, Date.now() + READ_TIMEOUT_MS, { retry: false });
  }

  private readDetails(code: string) {
    return this.catalog.readScopedDetails(code, Date.now() + READ_TIMEOUT_MS, { retry: false });
  }

  private async commit(claim: Claim, write: (tx: Transaction) => Promise<void>): Promise<void> {
    await this.database.$transaction(
      async (tx) => {
        // Lock the task before changing content. An expired/reassigned worker cannot
        // overwrite newer data or checkpoint a successor's task.
        const owned = await tx.tboCatalogSyncTask.updateMany({
          where: {
            id: claim.id,
            status: 'RUNNING',
            leaseToken: claim.leaseToken,
            leaseExpiresAt: { gt: new Date() },
          },
          data: {
            status: 'SUCCEEDED',
            completedAt: new Date(),
            leaseToken: null,
            leaseExpiresAt: null,
            lastError: null,
          },
        });
        if (owned.count !== 1)
          throw new DomainError('CATALOG_LEASE_LOST', 'Catalogue work was reclaimed.', 409);
        await write(tx);
      },
      { timeout: WRITE_TIMEOUT_MS },
    );
  }

  private async directory(claim: Claim): Promise<void> {
    const payload = parse(tboCountriesResponseSchema, await this.read('CountryList', {}));
    if (!payload.CountryList.length) throw invalidResponse();
    unique(payload.CountryList.map((country) => country.Code));
    await this.commit(claim, async (tx) => {
      const rows = payload.CountryList.map((country) => ({
        code: country.Code,
        name: country.Name,
      }));
      await tx.$executeRaw`
        INSERT INTO "TboCountry" ("scope", "code", "name", "active", "lastSeenSyncRunId", "updatedAt")
        SELECT ${this.catalog.scope}, c.code, c.name, true, ${claim.runId}::uuid, ${new Date()}
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS c(code text, name text)
        ON CONFLICT ("scope", "code") DO UPDATE SET "name" = EXCLUDED."name", "active" = true,
          "lastSeenSyncRunId" = EXCLUDED."lastSeenSyncRunId", "updatedAt" = EXCLUDED."updatedAt"
      `;
      await tx.tboCatalogSyncTask.createMany({
        data: rows.map((country) => ({
          runId: claim.runId,
          kind: 'COUNTRY',
          targetId: country.code,
        })),
        skipDuplicates: true,
      });
    });
  }

  private async country(claim: Claim): Promise<void> {
    const country = await this.database.tboCountry.findUniqueOrThrow({
      where: { scope_code: { scope: this.catalog.scope, code: claim.targetId } },
    });
    const payload = parse(
      tboCitiesResponseSchema,
      await this.read('CityList', { CountryCode: country.code }),
    );
    unique(payload.CityList.map((city) => city.Code));
    await this.commit(claim, async (tx) => {
      for (let offset = 0; offset < payload.CityList.length; offset += BATCH_SIZE) {
        const rows = payload.CityList.slice(offset, offset + BATCH_SIZE).map((city) => ({
          id: city.Code,
          name: city.Name,
          searchText: catalogSearchText(`${city.Name} ${country.name} ${country.code}`),
        }));
        const count = await tx.$executeRaw`
          INSERT INTO "TboDestination" ("scope", "id", "name", "countryCode", "searchText", "active", "lastSeenSyncRunId", "updatedAt")
          SELECT ${this.catalog.scope}, c.id, c.name, ${country.code}, c."searchText", true, ${claim.runId}::uuid, ${new Date()}
          FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS c(id text, name text, "searchText" text)
          ON CONFLICT ("scope", "id") DO UPDATE SET "name" = EXCLUDED."name", "searchText" = EXCLUDED."searchText",
            "active" = true, "lastSeenSyncRunId" = EXCLUDED."lastSeenSyncRunId", "updatedAt" = EXCLUDED."updatedAt"
          WHERE "TboDestination"."countryCode" = EXCLUDED."countryCode"
        `;
        if (count !== rows.length) throw invalidResponse();
        await tx.tboCatalogSyncTask.createMany({
          data: rows.map((city) => ({ runId: claim.runId, kind: 'CITY', targetId: city.id })),
          skipDuplicates: true,
        });
      }
      await tx.tboCountry.update({
        where: { scope_code: { scope: this.catalog.scope, code: country.code } },
        data: { destinationsRefreshedAt: new Date() },
      });
    });
  }

  private async city(claim: Claim): Promise<void> {
    const destination = await this.database.tboDestination.findUniqueOrThrow({
      where: { scope_id: { scope: this.catalog.scope, id: claim.targetId } },
      include: { country: { select: { name: true } } },
    });
    const payload = parse(
      tboCatalogResponseSchema,
      await this.read('TBOHotelCodeList', { CityCode: destination.id, IsDetailedResponse: 'true' }),
    );
    const { hotels, unnamedHotelIds, disputedHotelIds } = mapCityCatalog(
      payload.Hotels,
      destination,
      true,
    );
    await this.commit(claim, async (tx) => {
      const refreshedAt = new Date();
      const ownershipConflicts = await saveCityHotels(
        tx,
        this.catalog.scope,
        destination,
        hotels,
        unnamedHotelIds,
        refreshedAt,
        claim.runId,
        true,
      );
      const disputed = new Set([...disputedHotelIds, ...ownershipConflicts]);
      await queueHotelContentChecks(
        tx,
        this.catalog.scope,
        claim.runId,
        destination,
        unnamedHotelIds.filter((id) => !disputed.has(id)),
        'NAME',
      );
      await queueHotelContentChecks(
        tx,
        this.catalog.scope,
        claim.runId,
        destination,
        [...disputed],
        'LOCATION',
      );
      if (this.config.get('TBO_CATALOG_SYNC_DETAILS_ENABLED', { infer: true })) {
        for (let offset = 0; offset < hotels.length; offset += BATCH_SIZE)
          await tx.tboCatalogSyncTask.createMany({
            data: hotels
              .slice(offset, offset + BATCH_SIZE)
              .filter((hotel) => !disputed.has(hotel.id))
              .map((hotel) => ({ runId: claim.runId, kind: 'DETAIL', targetId: hotel.id })),
            skipDuplicates: true,
          });
      }
      await tx.tboDestination.update({
        where: { scope_id: { scope: this.catalog.scope, id: destination.id } },
        data: { hotelsRefreshedAt: refreshedAt },
      });
    });
  }

  private async reviewLocation(claim: Claim): Promise<void> {
    let result: ReturnType<typeof readMissingHotelName> | undefined;
    try {
      result = readMissingHotelName(claim.targetId, await this.readDetails(claim.targetId));
    } catch (error: unknown) {
      // A malformed or contradictory detail cannot certify the location. Keep
      // network, authentication and transient supplier errors retryable.
      if (!(error instanceof DomainError && error.code === 'INVALID_SUPPLIER_RESPONSE'))
        throw error;
    }
    await this.commit(claim, (tx) =>
      publishReviewedHotelLocation(
        tx,
        this.catalog.scope,
        claim.runId,
        claim.id,
        claim.targetId,
        result,
      ),
    );
  }

  private async recoverName(claim: Claim): Promise<void> {
    const scope = this.catalog.scope;
    const existing = await this.database.tboHotel.findUnique({
      where: { scope_id: { scope, id: claim.targetId } },
      select: { id: true },
    });
    const result = existing
      ? undefined
      : readMissingHotelName(claim.targetId, await this.readDetails(claim.targetId));
    await this.commit(claim, (tx) =>
      publishRecoveredHotelName(tx, scope, claim.runId, claim.id, claim.targetId, result),
    );
  }

  private async details(claim: Claim): Promise<void> {
    const row = await this.database.tboHotel.findUniqueOrThrow({
      where: { scope_id: { scope: this.catalog.scope, id: claim.targetId } },
    });
    const payload = parse(tboDetailsResponseSchema, await this.readDetails(row.id));
    const item = payload.HotelDetails[0];
    if (
      !item ||
      payload.HotelDetails.length !== 1 ||
      item.HotelCode !== row.id ||
      (item.CityId &&
        item.CityId !== row.destinationId &&
        !(await this.database.tboHotelDestination.count({
          where: {
            scope: this.catalog.scope,
            hotelId: row.id,
            destinationId: item.CityId,
            active: true,
          },
        })))
    )
      throw invalidResponse();
    const previous = parse(hotelSchema, row.content);
    if (item.CountryCode && previous.countryCode && item.CountryCode !== previous.countryCode)
      throw invalidResponse();
    const hotel = hotelSchema.parse({
      ...mapHotelDetails(item, previous),
      ...(item.CityId && item.CityId !== row.destinationId && previous.city
        ? { city: previous.city }
        : {}),
      source: 'live',
    });
    if (hotel.name.length > 500) throw invalidResponse();
    await this.commit(claim, async (tx) => {
      await tx.tboHotel.update({
        where: { scope_id: { scope: this.catalog.scope, id: row.id } },
        data: {
          name: hotel.name,
          searchText: catalogSearchText(hotel.name),
          content: json(hotel),
          detailsRefreshedAt: new Date(),
        },
      });
    });
  }

  private async fail(claim: Claim, error: unknown): Promise<void> {
    const code = error instanceof DomainError ? error.code : 'CATALOG_SYNC_FAILED';
    const terminal =
      claim.attempts >= MAX_ATTEMPTS ||
      [
        'INVALID_SUPPLIER_RESPONSE',
        'CATALOG_TASK_INVALID',
        'SUPPLIER_AUTHENTICATION_FAILED',
        'SUPPLIER_ACCOUNT_BLOCKED',
      ].includes(code);
    await this.database.$transaction(async (tx) => {
      await this.lockSchedule(tx);
      const changed = await tx.tboCatalogSyncTask.updateMany({
        where: { id: claim.id, status: 'RUNNING', leaseToken: claim.leaseToken },
        data: {
          status: terminal ? 'FAILED' : 'PENDING',
          leaseToken: null,
          leaseExpiresAt: null,
          lastError: code,
          availableAt: new Date(
            Date.now() + Math.min(3_600_000, 30_000 * 2 ** (claim.attempts - 1)),
          ),
        },
      });
      if (!changed.count || !terminal) return;
      // A malformed city or hotel cannot invalidate other destinations. Preserve
      // the failed task for repair, and only finalize a complete successful run.
      if (
        (claim.kind === 'CITY' ||
          claim.kind === 'DETAIL' ||
          claim.kind === 'NAME' ||
          claim.kind === 'LOCATION') &&
        code === 'INVALID_SUPPLIER_RESPONSE'
      ) {
        const remaining = await tx.tboCatalogSyncTask.findFirst({
          where: { runId: claim.runId, status: { in: ['PENDING', 'RUNNING'] } },
          select: { id: true },
        });
        if (remaining) return;
      }
      await tx.tboCatalogSyncRun.update({
        where: { id: claim.runId },
        data: { status: 'FAILED', lastError: code },
      });
    });
    this.warn('catalog-sync-task', error);
  }

  private warn(operation: string, error: unknown): void {
    this.logger.warn({
      operation,
      code: error instanceof DomainError ? error.code : 'CATALOG_SYNC_FAILED',
    });
  }
}
