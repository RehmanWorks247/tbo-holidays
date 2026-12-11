import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { airCertificationPayload } from './tbo-air-certification';
import { readSupplierJson } from './tbo-response';

function supplierEndpoints(config: ConfigService<Environment, true>) {
  const production = config.get('TBO_AIR_ENVIRONMENT', { infer: true }) === 'production';
  const auth = production
    ? config.get('TBO_AIR_AUTH_URL', { infer: true })
    : 'https://xmloutapi.tboair.com/API/V1/Authenticate/ValidateAgency';
  const inventory = production
    ? config.get('TBO_AIR_INVENTORY_BASE_URL', { infer: true })
    : 'https://api-stage.tboair.com/InternalAirService.svc/rest';
  const booking = production
    ? config.get('TBO_AIR_BOOKING_BASE_URL', { infer: true })
    : 'https://xmloutbookingapi.tboair.com/api/v1/Booking';
  const refund = production
    ? config.get('TBO_AIR_REFUND_URL', { infer: true })
    : 'https://tboairdemo.techmaster.in/API/API/v1/Queues/RefundApi';
  const method = (base: string | undefined, path: string) =>
    base && base.replace(/\/+$/, '') + '/' + path;
  return {
    Authenticate: auth,
    Search: method(inventory, 'Search/'),
    FareRule: method(inventory, 'FareRule/'),
    FareQuote: method(inventory, 'FareQuote/'),
    SSR: method(inventory, 'SSR/'),
    Book: method(booking, 'Book'),
    Ticket: method(booking, 'Ticket'),
    GetBookingDetails: method(booking, 'GetBookingDetails'),
    ReleasePNR: method(booking, 'ReleasePNR/'),
    RefundQuote: refund,
    Refund: refund,
  };
}
type AirEndpoints = ReturnType<typeof supplierEndpoints>;

export const TBO_AIR_AUDIT = Symbol('TBO_AIR_AUDIT');
export interface TboAirAuditEvent extends ReturnType<typeof airCertificationPayload> {
  operation: keyof AirEndpoints;
  outcome: 'received' | 'transport_error';
  durationMs: number;
  status?: number;
  request: {
    adults?: number;
    children?: number;
    infants?: number;
    journeyType?: number;
    segments?: number;
  };
  response?: {
    success?: boolean;
    responseStatus?: number;
    errorCode?: number;
    resultCount?: number;
    traceFingerprint?: string;
    priceChanged?: boolean;
    ssrDenied?: boolean;
    ticketStatus?: number;
  };
}
function auditResponse(wire: unknown): TboAirAuditEvent['response'] {
  const value = Array.isArray(wire) ? (wire[0] as unknown) : wire;
  const result = z
    .object({
      IsSuccess: z.boolean().optional(),
      Status: z.number().int().optional(),
      TrackingId: z.uuid().optional(),
      SSRDenied: z.boolean().optional(),
      ChangeInItinerary: z.object({ IsPriceChanged: z.boolean().optional() }).nullish(),
      Response: z
        .object({
          TraceId: z.uuid().optional(),
          IsPriceChanged: z.boolean().optional(),
          ResponseStatus: z.number().int().optional(),
          Error: z.object({ ErrorCode: z.number().int() }).optional(),
          Results: z.unknown().optional(),
        })
        .optional(),
    })
    .safeParse(value);
  if (!result.success) return {};
  const { Response, IsSuccess } = result.data;
  const trace = Response?.TraceId ?? result.data.TrackingId;
  return {
    success: IsSuccess,
    traceFingerprint: trace ? airFingerprint(trace.toLowerCase()) : undefined,
    priceChanged: Response?.IsPriceChanged ?? result.data.ChangeInItinerary?.IsPriceChanged,
    ssrDenied: result.data.SSRDenied,
    ticketStatus: result.data.Status,
    responseStatus: Response?.ResponseStatus,
    errorCode: Response?.Error?.ErrorCode,
    resultCount: Array.isArray(Response?.Results)
      ? Response.Results.reduce(
          (count: number, group: unknown) => count + (Array.isArray(group) ? group.length : 0),
          0,
        )
      : undefined,
  };
}
export const airFingerprint = (value: string) => createHash('sha256').update(value).digest('hex');
export const airInvalid = () =>
  new DomainError(
    'INVALID_SUPPLIER_RESPONSE',
    'The flight supplier returned an unsupported response.',
    502,
  );
export const airExpired = () =>
  new DomainError(
    'FLIGHT_OFFER_EXPIRED',
    'This flight search has expired. Search again for current fares.',
    409,
  );

const compareAndDelete =
  'if redis.call("GET",KEYS[1])==ARGV[1] then return redis.call("DEL",KEYS[1]) end return 0';
const authCooldownMs = 30_000;
const authFailedLock = 'authentication-failed';
// Convert only our own lock so a slow failure cannot mask a newer owner's session.
const coolDownAuthentication = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
  end
  return 0
`;
const authResponse = z.object({
  IsSuccess: z.literal(true),
  TokenId: z.string().trim().min(1).max(256),
});
const status = z.object({
  Response: z.object({
    ResponseStatus: z.number().int(),
    Error: z.object({ ErrorCode: z.number().int() }),
  }),
});
const authError = () =>
  new DomainError(
    'FLIGHT_AUTHENTICATION_FAILED',
    'Flight supplier authentication requires attention.',
    503,
  );

@Injectable()
export class TboAirClient {
  readonly cacheScope: string;
  private readonly sessionKey: string;
  private readonly endpoints: AirEndpoints;
  constructor(
    private readonly config: ConfigService<Environment, true>,
    private readonly redis: RedisService,
    @Optional() @Inject(TBO_AIR_AUDIT) private readonly audit?: (event: TboAirAuditEvent) => void,
  ) {
    this.endpoints = supplierEndpoints(config);
    const environment = config.get('TBO_AIR_ENVIRONMENT', { infer: true }) ?? 'staging';
    // Keep existing staging quotes and reservations bound to their original identity.
    const account = [this.endpoints.Authenticate, config.get('TBO_AIR_USERNAME', { infer: true })];
    if (environment === 'production')
      account.push(environment, this.endpoints.Search, this.endpoints.Book);
    this.cacheScope = airFingerprint(JSON.stringify(account));
    // A changed egress IP needs its own agency session, while old orders retain the same account for lookup.
    this.sessionKey =
      'tbo-air:' +
      environment +
      ':session:' +
      airFingerprint(JSON.stringify([this.cacheScope, this.config.get('TBO_AIR_SERVER_IP')]));
  }

  private assertReads() {
    if (!this.config.get('TBO_AIR_READS_ENABLED', { infer: true })) {
      throw new DomainError(
        'FLIGHT_SUPPLIER_NOT_CONFIGURED',
        'Flight inventory is unavailable until the supplier connection is configured.',
        503,
      );
    }
  }

  assertBookingAvailable() {
    this.assertReads();
    if (!this.config.get('TBO_AIR_BOOKINGS_ENABLED', { infer: true })) {
      throw new DomainError(
        'FLIGHT_BOOKINGS_DISABLED',
        'Flight reservations are unavailable.',
        503,
      );
    }
  }

  private async post(operation: keyof AirEndpoints, body: Record<string, unknown>) {
    const url = this.endpoints[operation];
    if (!url)
      throw new DomainError(
        'FLIGHT_SUPPLIER_NOT_CONFIGURED',
        'The flight supplier endpoint is unavailable.',
        503,
      );
    const mutation =
      operation === 'Book' ||
      operation === 'Ticket' ||
      operation === 'ReleasePNR' ||
      operation === 'Refund';
    const timeout = mutation ? 300_000 : this.config.get('TBO_AIR_TIMEOUT_MS', { infer: true });
    const started = Date.now();
    let statusCode: number | undefined;
    let wire: unknown;
    let outcome: TboAirAuditEvent['outcome'] = 'transport_error';
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
        redirect: 'error',
      });
      statusCode = response.status;
      if (!response.ok) throw new Error('HTTP failure');
      wire = await readSupplierJson(
        response,
        operation === 'Search' ? 32 * 1024 * 1024 : 8 * 1024 * 1024,
      );
      outcome = 'received';
      return wire;
    } catch {
      if (operation === 'Authenticate') throw authError();
      throw new DomainError(
        mutation ? 'FLIGHT_OUTCOME_UNKNOWN' : 'FLIGHT_SUPPLIER_UNAVAILABLE',
        mutation
          ? 'The supplier reservation outcome needs reconciliation.'
          : 'The flight supplier is temporarily unavailable.',
        503,
      );
    } finally {
      // Only the certification verifier installs this hook. Its contract cannot carry raw supplier or guest data.
      try {
        this.audit?.({
          operation,
          outcome,
          status: statusCode,
          durationMs: Date.now() - started,
          request: {
            adults: typeof body.AdultCount === 'number' ? body.AdultCount : undefined,
            children: typeof body.ChildCount === 'number' ? body.ChildCount : undefined,
            infants: typeof body.InfantCount === 'number' ? body.InfantCount : undefined,
            journeyType: typeof body.JourneyType === 'number' ? body.JourneyType : undefined,
            segments: Array.isArray(body.Segments) ? body.Segments.length : undefined,
          },
          response: auditResponse(wire),
          ...airCertificationPayload(operation, body, wire),
        });
      } catch {
        // A failed optional observer must never reclassify an external request. The CLI owns evidence I/O.
        process.emitWarning('The flight certification observer failed.', {
          code: 'FLIGHT_AUDIT_FAILED',
        });
      }
    }
  }

  /** One agency session shared by API and worker processes. Never log the response or token. */
  async token(): Promise<string> {
    this.assertReads();
    const claim = randomUUID();
    const timeout = this.config.get('TBO_AIR_TIMEOUT_MS', { infer: true });
    const lock = this.sessionKey + ':lock';
    const deadline = Date.now() + timeout + 2000;
    do {
      const token = await this.redis.client.get(this.sessionKey);
      if (token) return token;
      const owner = await this.redis.client.get(lock);
      if (owner === authFailedLock) throw authError();
      if (!owner && (await this.redis.client.set(lock, claim, 'PX', timeout + 2000, 'NX'))) {
        try {
          const existing = await this.redis.client.get(this.sessionKey);
          if (existing) return existing;
          const result = authResponse.safeParse(
            await this.post('Authenticate', {
              UserName: this.config.get('TBO_AIR_USERNAME', { infer: true }),
              Password: this.config.get('TBO_AIR_PASSWORD', { infer: true }),
              IPAddress: this.config.get('TBO_AIR_SERVER_IP', { infer: true }),
              BookingMode: 'API',
            }),
          );
          if (!result.success) throw authError();
          await this.redis.client.set(this.sessionKey, result.data.TokenId, 'EX', 24 * 60 * 60);
          return result.data.TokenId;
        } catch (error: unknown) {
          if (error instanceof DomainError && error.code === 'FLIGHT_AUTHENTICATION_FAILED')
            await this.redis.client.eval(
              coolDownAuthentication,
              1,
              lock,
              claim,
              authFailedLock,
              authCooldownMs,
            );
          throw error;
        } finally {
          await this.redis.client.eval(compareAndDelete, 1, lock, claim);
        }
      }
      await delay(200);
    } while (Date.now() < deadline);
    throw authError();
  }

  async read(
    operation: 'Search' | 'FareRule' | 'FareQuote' | 'SSR',
    token: string,
    body: Record<string, unknown>,
  ) {
    this.assertReads();
    const response = await this.post(operation, { ...body, TokenId: token });
    const envelope = status.safeParse(response);
    if (!envelope.success) throw airInvalid();
    const {
      ResponseStatus,
      Error: { ErrorCode },
    } = envelope.data.Response;
    if (ErrorCode === 6) {
      await this.redis.client.eval(compareAndDelete, 1, this.sessionKey, token);
      throw authError();
    }
    if (ResponseStatus === 4) throw airExpired();
    if (ResponseStatus !== 1 || ErrorCode !== 0) {
      throw new DomainError(
        'FLIGHT_REQUEST_REJECTED',
        'The flight supplier could not complete this request.',
        502,
      );
    }
    return response;
  }

  async mutate(operation: 'Book' | 'Ticket', body: Record<string, unknown>) {
    this.assertBookingAvailable();
    // A single external attempt. Recovery always uses GetBookingDetails.
    return this.post(operation, body);
  }

  assertRefundAvailable() {
    this.assertReads();
    if (!this.config.get('TBO_AIR_REFUNDS_ENABLED', { infer: true }))
      throw new DomainError(
        'FLIGHT_REFUNDS_DISABLED',
        'Supplier flight refunds are unavailable.',
        503,
      );
  }

  async refundQuote(body: Record<string, unknown>) {
    this.assertRefundAvailable();
    return this.post('RefundQuote', { ...body, TokenId: await this.token(), TaskType: 1 });
  }

  async refund(body: Record<string, unknown>) {
    this.assertRefundAvailable();
    return this.post('Refund', { ...body, TokenId: await this.token(), TaskType: 2 });
  }

  assertReleaseAvailable() {
    this.assertReads();
    if (!this.config.get('TBO_AIR_RELEASES_ENABLED', { infer: true }))
      throw new DomainError('FLIGHT_RELEASE_DISABLED', 'Flight hold release is unavailable.', 503);
  }

  async release(body: Record<string, unknown>) {
    this.assertReleaseAvailable();
    const result = await this.post('ReleasePNR', { ...body, TokenId: await this.token() });
    if (
      !z
        .object({ IsSuccess: z.literal(true), Errors: z.array(z.unknown()).max(0) })
        .safeParse(result).success
    )
      throw new DomainError(
        'FLIGHT_OUTCOME_UNKNOWN',
        'The supplier release requires reconciliation.',
        503,
      );
  }

  async lookup(body: Record<string, unknown>) {
    this.assertReads();
    return this.post('GetBookingDetails', { ...body, TokenId: await this.token() });
  }
}
