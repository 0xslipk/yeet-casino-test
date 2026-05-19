import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FastifyRequest } from 'fastify';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  HMAC_AUTHORIZATION_HEADER,
  HMAC_REQUIRED_SCHEME,
  HMAC_SIGNATURE_HEX_LENGTH,
  HMAC_SKIP_AUTH_METADATA,
} from './hmac.constants';
import { EnvService } from '../env/env.service';

const HEX_REGEX = /^[0-9a-f]+$/i;

interface RawBodyRequest extends FastifyRequest {
  rawBody?: Buffer | string;
}

@Injectable()
export class HmacAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly env: EnvService,
  ) {}

  public canActivate(context: ExecutionContext): boolean {
    const skipAuth = this.reflector.getAllAndOverride<boolean>(
      HMAC_SKIP_AUTH_METADATA,
      [context.getHandler(), context.getClass()],
    );

    if (skipAuth) {
      return true;
    }

    const req = context.switchToHttp().getRequest<RawBodyRequest>();
    const signature = this.extractSignature(
      req.headers[HMAC_AUTHORIZATION_HEADER],
    );

    if (!signature) {
      throw new ForbiddenException('Forbidden');
    }

    const expectedSignature = createHmac('sha256', this.env.HMAC_SHARED_SECRET)
      .update(this.getRawBody(req))
      .digest('hex');

    if (!this.constantTimeHexEquals(signature, expectedSignature)) {
      throw new ForbiddenException('Forbidden');
    }

    return true;
  }

  private extractSignature(
    headerValue: string | string[] | undefined,
  ): string | null {
    if (!headerValue) {
      return null;
    }

    const authorization = Array.isArray(headerValue)
      ? headerValue[0]
      : headerValue;
    const parts = authorization.trim().split(/\s+/);

    if (parts.length !== 2) {
      return null;
    }

    const [scheme, signature] = parts;

    if (scheme.toUpperCase() !== HMAC_REQUIRED_SCHEME.toUpperCase()) {
      return null;
    }

    if (
      signature.length !== HMAC_SIGNATURE_HEX_LENGTH ||
      signature.length % 2 !== 0 ||
      !HEX_REGEX.test(signature)
    ) {
      return null;
    }

    return signature.toLowerCase();
  }

  private getRawBody(req: RawBodyRequest): Buffer {
    if (Buffer.isBuffer(req.rawBody)) {
      return req.rawBody;
    }

    if (typeof req.rawBody === 'string') {
      return Buffer.from(req.rawBody, 'utf8');
    }

    return Buffer.alloc(0);
  }

  private constantTimeHexEquals(a: string, b: string): boolean {
    if (a.length !== b.length) {
      return false;
    }

    const bufferA = Buffer.from(a, 'hex');
    const bufferB = Buffer.from(b, 'hex');

    if (bufferA.length !== bufferB.length) {
      return false;
    }

    return timingSafeEqual(bufferA, bufferB);
  }
}
