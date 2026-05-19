import { PinoLogger } from 'nestjs-pino';
import t from 'tap';
import { IdempotencyService } from './idempotency.service';
import { EnvService } from '../env/env.service';

const NOOP_LOGGER = {
  error: () => undefined,
} as unknown as PinoLogger;

function createService(ttlMs = 1000, lockTtlMs = 1000): IdempotencyService {
  return new IdempotencyService({
    IDEMPOTENCY_TTL_MS: ttlMs,
    IDEMPOTENCY_LOCK_TTL_MS: lockTtlMs,
  } as EnvService, NOOP_LOGGER);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

t.test('IdempotencyService', (t) => {
  t.test('createCacheKey should include prefix and principal', (t) => {
    const service = createService();

    t.equal(
      service.createCacheKey(
        '6f530d50-ce77-4d9a-8f8f-c21144f37f53',
        'anonymous_user',
      ),
      'idempotency:anonymous_user:6f530d50-ce77-4d9a-8f8f-c21144f37f53',
    );
    t.end();
  });

  t.test('should acquire lock on first request', (t) => {
    const service = createService();
    const cacheKey = service.createCacheKey(
      '6f530d50-ce77-4d9a-8f8f-c21144f37f53',
      'user-1',
    );

    const first = service.acquireOrLookup(cacheKey, 'fingerprint-a', 'user-1');
    const second = service.acquireOrLookup(cacheKey, 'fingerprint-a', 'user-1');

    t.equal(first, null);
    t.equal(second?.status, 'lock');
    t.end();
  });

  t.test('should return cached done entry after success persistence', (t) => {
    const service = createService();
    const cacheKey = service.createCacheKey(
      '6f530d50-ce77-4d9a-8f8f-c21144f37f53',
      'user-1',
    );

    service.acquireOrLookup(cacheKey, 'fingerprint-a', 'user-1');
    service.persistSuccess(cacheKey, {
      fingerprint: 'fingerprint-a',
      principalId: 'user-1',
      statusCode: 201,
      responseBody: { tx_id: 'tx-1' },
    });

    const existing = service.acquireOrLookup(
      cacheKey,
      'fingerprint-a',
      'user-1',
    );

    t.equal(existing?.status, 'done');
    t.equal(existing?.statusCode, 201);
    t.same(existing?.responseBody, { tx_id: 'tx-1' });
    t.end();
  });

  t.test('should release in-flight lock', (t) => {
    const service = createService();
    const cacheKey = service.createCacheKey(
      '6f530d50-ce77-4d9a-8f8f-c21144f37f53',
      'user-1',
    );

    service.acquireOrLookup(cacheKey, 'fingerprint-a', 'user-1');
    service.releaseLock(cacheKey);

    const afterRelease = service.acquireOrLookup(
      cacheKey,
      'fingerprint-a',
      'user-1',
    );

    t.equal(afterRelease, null);
    t.end();
  });

  t.test('should expire locks after lock ttl', async (t) => {
    const service = createService(1000, 5);
    const cacheKey = service.createCacheKey(
      '6f530d50-ce77-4d9a-8f8f-c21144f37f53',
      'user-1',
    );

    service.acquireOrLookup(cacheKey, 'fingerprint-a', 'user-1');
    await wait(15);

    const afterExpiry = service.acquireOrLookup(
      cacheKey,
      'fingerprint-a',
      'user-1',
    );
    const secondAfterExpiry = service.acquireOrLookup(
      cacheKey,
      'fingerprint-a',
      'user-1',
    );

    t.equal(afterExpiry, null);
    t.equal(secondAfterExpiry?.status, 'lock');
    t.end();
  });

  t.test('should expire done entries after idempotency ttl', async (t) => {
    const service = createService(5, 1000);
    const cacheKey = service.createCacheKey(
      '6f530d50-ce77-4d9a-8f8f-c21144f37f53',
      'user-1',
    );

    service.acquireOrLookup(cacheKey, 'fingerprint-a', 'user-1');
    service.persistSuccess(cacheKey, {
      fingerprint: 'fingerprint-a',
      principalId: 'user-1',
      statusCode: 201,
      responseBody: { tx_id: 'tx-1' },
    });

    await wait(15);

    const afterExpiry = service.acquireOrLookup(
      cacheKey,
      'fingerprint-a',
      'user-1',
    );
    const secondAfterExpiry = service.acquireOrLookup(
      cacheKey,
      'fingerprint-a',
      'user-1',
    );

    t.equal(afterExpiry, null);
    t.equal(secondAfterExpiry?.status, 'lock');
    t.end();
  });

  t.end();
});
