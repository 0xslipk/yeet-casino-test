import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';
import { IDEMPOTENCY_REQUIRED_METADATA } from './idempotency.constants';

export const Idempotent = (): MethodDecorator =>
  applyDecorators(
    SetMetadata(IDEMPOTENCY_REQUIRED_METADATA, true),
    ApiHeader({
      name: 'Idempotency-Key',
      required: true,
      description:
        'UUIDv4 idempotency key used to safely retry the same request',
      schema: { type: 'string', format: 'uuid' },
    }),
  );
