import { createHmac } from 'node:crypto';
import { HMAC_REQUIRED_SCHEME } from '../hmac/hmac.constants';

export function toRawBodyBytes(body?: Buffer | object | string): Buffer {
  if (Buffer.isBuffer(body)) {
    return body;
  }

  if (typeof body === 'string') {
    return Buffer.from(body, 'utf8');
  }

  if (body && typeof body === 'object') {
    return Buffer.from(JSON.stringify(body), 'utf8');
  }

  return Buffer.alloc(0);
}

export function createHmacAuthorization(
  secret: string,
  body?: Buffer | object | string,
): string {
  const signature = createHmac('sha256', secret)
    .update(toRawBodyBytes(body))
    .digest('hex');

  return `${HMAC_REQUIRED_SCHEME} ${signature}`;
}
