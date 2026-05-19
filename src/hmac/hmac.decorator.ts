import { SetMetadata } from '@nestjs/common';
import { HMAC_SKIP_AUTH_METADATA } from './hmac.constants';

export function SkipHmacAuth(): ClassDecorator & MethodDecorator {
  return SetMetadata(HMAC_SKIP_AUTH_METADATA, true);
}
