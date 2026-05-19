import { Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { IDEMPOTENCY_CACHE_PREFIX } from './idempotency.constants';
import {
  IdempotencyCachedEntry,
  PersistSuccessInput,
} from './idempotency.types';
import { EnvService } from '../env/env.service';

@Injectable()
export class IdempotencyService {
  private readonly cache = new Map<string, IdempotencyCachedEntry>();

  constructor(
    private readonly env: EnvService,
    @InjectPinoLogger(IdempotencyService.name)
    private readonly logger: PinoLogger,
  ) {}

  public createCacheKey(idempotencyKey: string, principalId: string): string {
    return `${IDEMPOTENCY_CACHE_PREFIX}:${principalId}:${idempotencyKey}`;
  }

  public acquireOrLookup(
    cacheKey: string,
    fingerprint: string,
    principalId: string,
  ): IdempotencyCachedEntry | null {
    try {
      const existing = this.getActiveEntry(cacheKey);

      if (!existing) {
        this.cache.set(cacheKey, {
          status: 'lock',
          fingerprint,
          principalId,
          expiresAt: Date.now() + this.env.IDEMPOTENCY_LOCK_TTL_MS,
        });

        return null;
      }

      return existing;
    } catch (err) {
      this.logger.error(
        {
          err,
          cacheKey,
          principalId,
        },
        'Error acquiring or looking up idempotency key',
      );
      throw err;
    }
  }

  public persistSuccess(cacheKey: string, input: PersistSuccessInput): void {
    try {
      this.cache.set(cacheKey, {
        status: 'done',
        fingerprint: input.fingerprint,
        principalId: input.principalId,
        statusCode: input.statusCode,
        responseBody: input.responseBody,
        expiresAt: Date.now() + this.env.IDEMPOTENCY_TTL_MS,
      });
    } catch (err) {
      this.logger.error(
        {
          err,
          cacheKey,
          principalId: input.principalId,
        },
        'Error persisting idempotency success',
      );
      throw err;
    }
  }

  public releaseLock(cacheKey: string): void {
    try {
      const existing = this.getActiveEntry(cacheKey);

      if (existing?.status === 'lock') {
        this.cache.delete(cacheKey);
      }
    } catch (err) {
      this.logger.error(
        {
          err,
          cacheKey,
        },
        'Error releasing idempotency lock',
      );
      throw err;
    }
  }

  private getActiveEntry(cacheKey: string): IdempotencyCachedEntry | null {
    const existing = this.cache.get(cacheKey);

    if (!existing) {
      return null;
    }

    if (existing.expiresAt <= Date.now()) {
      this.cache.delete(cacheKey);
      return null;
    }

    return existing;
  }
}
