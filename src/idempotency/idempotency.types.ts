export type IdempotencyEntryStatus = 'lock' | 'done';

export interface IdempotencyCachedEntry {
  status: IdempotencyEntryStatus;
  fingerprint: string;
  principalId: string;
  statusCode?: number;
  responseBody?: unknown;
  expiresAt: number;
}

export interface PersistSuccessInput {
  fingerprint: string;
  principalId: string;
  statusCode: number;
  responseBody: unknown;
}
