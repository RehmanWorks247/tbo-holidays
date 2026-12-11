import { Injectable } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { z } from 'zod';

import { RedisService } from './redis.service';

const incrementScript = `
local blocked = redis.call('PTTL', KEYS[2])
if blocked > 0 then return {0, 0, 1, blocked} end
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
if hits > tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[3])
  return {hits, ttl, 1, tonumber(ARGV[3])}
end
return {hits, ttl, 0, 0}
`;
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly redis: RedisService) {}
  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ) {
    const prefix = `throttle:${throttlerName}:${key}`;
    const result = z
      .tuple([z.number(), z.number(), z.number(), z.number()])
      .parse(
        await this.redis.client.eval(
          incrementScript,
          2,
          `${prefix}:hits`,
          `${prefix}:blocked`,
          ttl,
          limit,
          Math.max(1, blockDuration || ttl),
        ),
      );
    return {
      totalHits: result[0],
      timeToExpire: Math.max(0, Math.ceil(result[1] / 1000)),
      isBlocked: result[2] === 1,
      timeToBlockExpire: Math.max(0, Math.ceil(result[3] / 1000)),
    };
  }
}
