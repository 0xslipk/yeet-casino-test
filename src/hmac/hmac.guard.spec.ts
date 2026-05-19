import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { createHmac } from 'node:crypto';
import t from 'tap';
import {
  HMAC_REQUIRED_SCHEME,
  HMAC_SKIP_AUTH_METADATA,
} from './hmac.constants';
import { HmacAuthGuard } from './hmac.guard';
import { EnvService } from '../env/env.service';

function createExecutionContext(
  req: Record<string, unknown>,
): ExecutionContext {
  const context = new ExecutionContextHost(
    [req],
    HmacAuthGuard,
    createExecutionContext,
  );
  context.setType('http');

  return context;
}

function createGuard(skipAuth = false): HmacAuthGuard {
  const reflector = new Reflector();

  if (skipAuth) {
    Reflect.defineMetadata(
      HMAC_SKIP_AUTH_METADATA,
      true,
      createExecutionContext,
    );
  } else {
    Reflect.deleteMetadata(HMAC_SKIP_AUTH_METADATA, createExecutionContext);
  }

  const env = {
    HMAC_SHARED_SECRET: 'test',
  } as EnvService;

  return new HmacAuthGuard(reflector, env);
}

t.test('HmacAuthGuard', (t) => {
  t.test('should bypass auth when metadata disables it', (t) => {
    const guard = createGuard(true);
    const allowed = guard.canActivate(createExecutionContext({ headers: {} }));

    t.equal(allowed, true);
    t.end();
  });

  t.test('should reject missing authorization header', (t) => {
    const guard = createGuard();

    try {
      guard.canActivate(
        createExecutionContext({ headers: {}, rawBody: Buffer.alloc(0) }),
      );
      t.fail('Expected request to fail without authorization header');
    } catch (error) {
      t.type(error, ForbiddenException);
      t.equal((error as ForbiddenException).getStatus(), 403);
    }

    t.end();
  });

  t.test('should reject malformed scheme', (t) => {
    const guard = createGuard();

    try {
      guard.canActivate(
        createExecutionContext({
          headers: {
            authorization: 'Bearer abc',
          },
          rawBody: Buffer.alloc(0),
        }),
      );
      t.fail('Expected request to fail with malformed scheme');
    } catch (error) {
      t.type(error, ForbiddenException);
      t.equal((error as ForbiddenException).getStatus(), 403);
    }

    t.end();
  });

  t.test('should reject invalid hex signature', (t) => {
    const guard = createGuard();

    try {
      guard.canActivate(
        createExecutionContext({
          headers: {
            authorization: `${HMAC_REQUIRED_SCHEME} invalid-signature`,
          },
          rawBody: Buffer.alloc(0),
        }),
      );
      t.fail('Expected request to fail with invalid signature format');
    } catch (error) {
      t.type(error, ForbiddenException);
      t.equal((error as ForbiddenException).getStatus(), 403);
    }

    t.end();
  });

  t.test('should reject invalid signature', (t) => {
    const guard = createGuard();

    try {
      guard.canActivate(
        createExecutionContext({
          headers: {
            authorization: `${HMAC_REQUIRED_SCHEME} 442c4cd8926008096225416b21f5a1862fbf4fc4e5224362e3b463e85a39f401`,
          },
          rawBody: Buffer.from(
            '{"user_id":"8|USDT|USD","currency":"USD","game":"acceptance:test"}',
            'utf8',
          ),
        }),
      );
      t.fail('Expected request to fail with invalid signature value');
    } catch (error) {
      t.type(error, ForbiddenException);
      t.equal((error as ForbiddenException).getStatus(), 403);
    }

    t.end();
  });

  t.test('should accept valid signature for exact raw body bytes', (t) => {
    const guard = createGuard();
    const rawBody = Buffer.from(
      '{"user_id":"8|USDT|USD","currency":"USD","game":"acceptance:test"}',
      'utf8',
    );
    const signature = createHmac('sha256', 'test')
      .update(rawBody)
      .digest('hex');

    const allowed = guard.canActivate(
      createExecutionContext({
        body: {
          currency: 'USD',
          game: 'acceptance:test',
          user_id: '8|USDT|USD',
        },
        headers: {
          authorization: `${HMAC_REQUIRED_SCHEME} ${signature}`,
        },
        rawBody,
      }),
    );

    t.equal(allowed, true);
    t.end();
  });

  t.end();
});
