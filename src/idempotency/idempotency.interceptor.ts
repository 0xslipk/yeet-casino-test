import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'crypto';
import { FastifyReply, FastifyRequest } from 'fastify';
import { Observable, of, throwError } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';
import {
  IDEMPOTENCY_HEADER,
  IDEMPOTENCY_REPLAY_HEADER,
  IDEMPOTENCY_REQUIRED_METADATA,
  USER_ANONYMOUS_ID,
  UUID_V4_REGEX,
} from './idempotency.constants';
import { IdempotencyService } from './idempotency.service';

interface UserRequest extends FastifyRequest {
  user?: {
    id?: string;
  };
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly idempotencyService: IdempotencyService,
  ) {}

  public intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    const required = this.reflector.getAllAndOverride<boolean>(
      IDEMPOTENCY_REQUIRED_METADATA,
      [context.getHandler(), context.getClass()],
    );

    if (!required) {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req = http.getRequest<UserRequest>();
    const res = http.getResponse<FastifyReply>();
    const rawIdempotencyKey = req.headers?.[IDEMPOTENCY_HEADER];
    const idempotencyKey = Array.isArray(rawIdempotencyKey)
      ? rawIdempotencyKey[0]
      : rawIdempotencyKey;

    if (!idempotencyKey) {
      return throwError(
        () => new BadRequestException('Missing Idempotency-Key header'),
      );
    }

    if (!UUID_V4_REGEX.test(idempotencyKey)) {
      return throwError(
        () => new BadRequestException('Idempotency-Key must be a UUIDv4'),
      );
    }

    const principalId = req.user?.id ?? USER_ANONYMOUS_ID;
    const cacheKey = this.idempotencyService.createCacheKey(
      idempotencyKey,
      principalId,
    );
    const fingerprint = this.fingerprintBody(req.body);
    const existing = this.idempotencyService.acquireOrLookup(
      cacheKey,
      fingerprint,
      principalId,
    );

    if (existing?.status === 'done') {
      if (existing.fingerprint !== fingerprint) {
        return throwError(
          () =>
            new UnprocessableEntityException(
              'Idempotency-Key reused with a different request body',
            ),
        );
      }

      if (existing.principalId !== principalId) {
        return throwError(
          () =>
            new ConflictException(
              'Idempotency-Key already used by another principal',
            ),
        );
      }

      if (typeof existing.statusCode === 'number') {
        res.status(existing.statusCode);
      }

      res.header(IDEMPOTENCY_REPLAY_HEADER, 'true');
      return of(existing.responseBody);
    }

    if (existing?.status === 'lock') {
      return throwError(
        () =>
          new ConflictException(
            'A request with this Idempotency-Key is already in progress',
          ),
      );
    }

    return next.handle().pipe(
      tap((response) => {
        this.idempotencyService.persistSuccess(cacheKey, {
          fingerprint,
          principalId,
          statusCode: res.statusCode,
          responseBody: response,
        });
      }),
      catchError((error: unknown) => {
        this.idempotencyService.releaseLock(cacheKey);
        return throwError(() => error);
      }),
    );
  }

  private fingerprintBody(body: unknown): string {
    const canonical = this.canonicalJson(body);

    return createHash('sha256').update(canonical).digest('hex');
  }

  private canonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object') {
      return JSON.stringify(value ?? null);
    }

    if (Array.isArray(value)) {
      return `[${value.map((item) => this.canonicalJson(item)).join(',')}]`;
    }

    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();

    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${this.canonicalJson(obj[key])}`)
      .join(',')}}`;
  }
}
