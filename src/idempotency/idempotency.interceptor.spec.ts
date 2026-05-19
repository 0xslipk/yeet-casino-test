import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { PinoLogger } from 'nestjs-pino';
import { lastValueFrom, of, throwError } from 'rxjs';
import t from 'tap';
import {
  IDEMPOTENCY_HEADER,
  IDEMPOTENCY_REPLAY_HEADER,
  IDEMPOTENCY_REQUIRED_METADATA,
} from './idempotency.constants';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import { IdempotencyService } from './idempotency.service';
import { EnvService } from '../env/env.service';

const VALID_KEY = '6f530d50-ce77-4d9a-8f8f-c21144f37f53';
const NOOP_LOGGER = {
  error: () => undefined,
} as unknown as PinoLogger;

interface TestReply {
  statusCode: number;
  sentHeaders: Record<string, string>;
  status: (code: number) => TestReply;
  header: (name: string, value: string) => TestReply;
}

function createReply(statusCode = 201): TestReply {
  return {
    statusCode,
    sentHeaders: {},
    status(this: TestReply, code: number): TestReply {
      this.statusCode = code;
      return this;
    },
    header(this: TestReply, name: string, value: string): TestReply {
      this.sentHeaders[name] = value;
      return this;
    },
  };
}

function createExecutionContext(
  req: Record<string, unknown>,
  res: TestReply,
): ExecutionContext {
  const context = new ExecutionContextHost(
    [req, res],
    IdempotencyInterceptor,
    createExecutionContext,
  );
  context.setType('http');

  return context;
}

function createInterceptor(required = true): {
  interceptor: IdempotencyInterceptor;
  service: IdempotencyService;
} {
  const reflector = new Reflector();

  if (required) {
    Reflect.defineMetadata(
      IDEMPOTENCY_REQUIRED_METADATA,
      true,
      createExecutionContext,
    );
  } else {
    Reflect.deleteMetadata(
      IDEMPOTENCY_REQUIRED_METADATA,
      createExecutionContext,
    );
  }

  const service = new IdempotencyService({
    IDEMPOTENCY_TTL_MS: 1000,
    IDEMPOTENCY_LOCK_TTL_MS: 1000,
  } as EnvService, NOOP_LOGGER);

  return {
    interceptor: new IdempotencyInterceptor(reflector, service),
    service,
  };
}

t.test('IdempotencyInterceptor', (t) => {
  t.test('should bypass non-idempotent routes', async (t) => {
    const { interceptor } = createInterceptor(false);
    const req = {
      headers: {},
      body: { amount: 10 },
    };
    const res = createReply();
    let calls = 0;

    const handler: CallHandler = {
      handle: () => {
        calls += 1;
        return of({ tx_id: 'tx-1' });
      },
    };

    const result = await lastValueFrom(
      interceptor.intercept(createExecutionContext(req, res), handler),
    );

    t.same(result, { tx_id: 'tx-1' });
    t.equal(calls, 1);
  });

  t.test('should require Idempotency-Key header', async (t) => {
    const { interceptor } = createInterceptor(true);
    const req = {
      headers: {},
      body: { amount: 10 },
    };
    const res = createReply();

    try {
      await lastValueFrom(
        interceptor.intercept(createExecutionContext(req, res), {
          handle: () => of({ tx_id: 'tx-1' }),
        }),
      );
      t.fail('Expected request to fail without idempotency key');
    } catch (error) {
      t.type(error, BadRequestException);
      t.equal((error as BadRequestException).getStatus(), 400);
    }
  });

  t.test('should validate idempotency key format', async (t) => {
    const { interceptor } = createInterceptor(true);
    const req = {
      headers: {
        [IDEMPOTENCY_HEADER]: 'not-a-uuid',
      },
      body: { amount: 10 },
    };
    const res = createReply();

    try {
      await lastValueFrom(
        interceptor.intercept(createExecutionContext(req, res), {
          handle: () => of({ tx_id: 'tx-1' }),
        }),
      );
      t.fail('Expected request to fail with invalid idempotency key');
    } catch (error) {
      t.type(error, BadRequestException);
      t.equal((error as BadRequestException).getStatus(), 400);
    }
  });

  t.test(
    'should replay original tx_id and avoid duplicate execution',
    async (t) => {
      const { interceptor } = createInterceptor(true);
      let calls = 0;

      const handler: CallHandler = {
        handle: () => {
          calls += 1;
          return of({ tx_id: `tx-${calls}` });
        },
      };

      const reqA = {
        headers: {
          [IDEMPOTENCY_HEADER]: VALID_KEY,
        },
        body: { amount: 10 },
      };
      const resA = createReply(201);

      const reqB = {
        headers: {
          [IDEMPOTENCY_HEADER]: VALID_KEY,
        },
        body: { amount: 10 },
      };
      const resB = createReply(200);

      const first = await lastValueFrom(
        interceptor.intercept(createExecutionContext(reqA, resA), handler),
      );
      const second = await lastValueFrom(
        interceptor.intercept(createExecutionContext(reqB, resB), handler),
      );

      t.same(first, { tx_id: 'tx-1' });
      t.same(second, { tx_id: 'tx-1' });
      t.equal(calls, 1);
      t.equal(resB.statusCode, 201);
      t.equal(resB.sentHeaders[IDEMPOTENCY_REPLAY_HEADER], 'true');
    },
  );

  t.test('should reject same key with different body', async (t) => {
    const { interceptor } = createInterceptor(true);
    let calls = 0;

    const handler: CallHandler = {
      handle: () => {
        calls += 1;
        return of({ tx_id: `tx-${calls}` });
      },
    };

    await lastValueFrom(
      interceptor.intercept(
        createExecutionContext(
          {
            headers: { [IDEMPOTENCY_HEADER]: VALID_KEY },
            body: { amount: 10 },
          },
          createReply(),
        ),
        handler,
      ),
    );

    try {
      await lastValueFrom(
        interceptor.intercept(
          createExecutionContext(
            {
              headers: { [IDEMPOTENCY_HEADER]: VALID_KEY },
              body: { amount: 20 },
            },
            createReply(),
          ),
          handler,
        ),
      );
      t.fail('Expected request to fail when same key is reused with new body');
    } catch (error) {
      t.type(error, UnprocessableEntityException);
      t.equal((error as UnprocessableEntityException).getStatus(), 422);
    }

    t.equal(calls, 1);
  });

  t.test('should reject concurrent in-flight duplicate request', async (t) => {
    const { interceptor, service } = createInterceptor(true);
    const cacheKey = service.createCacheKey(VALID_KEY, 'anonymous_user');

    service.acquireOrLookup(cacheKey, 'fingerprint-a', 'anonymous_user');

    try {
      await lastValueFrom(
        interceptor.intercept(
          createExecutionContext(
            {
              headers: { [IDEMPOTENCY_HEADER]: VALID_KEY },
              body: { amount: 10 },
            },
            createReply(),
          ),
          {
            handle: () => of({ tx_id: 'tx-1' }),
          },
        ),
      );
      t.fail('Expected request to fail while in-flight lock exists');
    } catch (error) {
      t.type(error, ConflictException);
      t.equal((error as ConflictException).getStatus(), 409);
    }
  });

  t.test('should release lock on error so retry can execute', async (t) => {
    const { interceptor } = createInterceptor(true);
    let calls = 0;

    const failingHandler: CallHandler = {
      handle: () => {
        calls += 1;
        return throwError(() => new BadRequestException('forced failure'));
      },
    };

    try {
      await lastValueFrom(
        interceptor.intercept(
          createExecutionContext(
            {
              headers: { [IDEMPOTENCY_HEADER]: VALID_KEY },
              body: { amount: 10 },
            },
            createReply(),
          ),
          failingHandler,
        ),
      );
      t.fail('Expected first request to fail');
    } catch (error) {
      t.type(error, BadRequestException);
      t.equal((error as BadRequestException).getStatus(), 400);
    }

    const retryResult = await lastValueFrom(
      interceptor.intercept(
        createExecutionContext(
          {
            headers: { [IDEMPOTENCY_HEADER]: VALID_KEY },
            body: { amount: 10 },
          },
          createReply(),
        ),
        {
          handle: () => {
            calls += 1;
            return of({ tx_id: `tx-${calls}` });
          },
        },
      ),
    );

    t.same(retryResult, { tx_id: 'tx-2' });
    t.equal(calls, 2);
  });

  t.end();
});
