import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { DataSourceOptions } from 'typeorm';
import { ActionLedgerEntity } from './entities/action-ledger.entity';
import { GameRoundEntity } from './entities/game-round.entity';
import { PendingRollbackEntity } from './entities/pending-rollback.entity';
import { PlayerWalletEntity } from './entities/player-wallet.entity';
import { CreatePersistenceFoundation1747699200000 } from './migrations/1747699200000-create-persistence-foundation';

export const DATABASE_ENTITIES = [
  ActionLedgerEntity,
  GameRoundEntity,
  PendingRollbackEntity,
  PlayerWalletEntity,
];

export const DATABASE_MIGRATIONS = [CreatePersistenceFoundation1747699200000];

export interface DatabaseConfigInput {
  database: string;
  host: string;
  password: string;
  port: number;
  ssl: boolean;
  username: string;
}

export function createDatabaseOptions(
  input: DatabaseConfigInput,
): DataSourceOptions {
  return {
    type: 'postgres',
    host: input.host,
    port: input.port,
    username: input.username,
    password: input.password,
    database: input.database,
    ssl: input.ssl,
    synchronize: false,
    logging: false,
    entities: DATABASE_ENTITIES,
    migrations: DATABASE_MIGRATIONS,
  };
}

export function createDatabaseModuleOptions(
  input: DatabaseConfigInput,
): TypeOrmModuleOptions {
  return createDatabaseOptions(input);
}

export function createDatabaseOptionsFromEnv(): DataSourceOptions {
  return createDatabaseOptions({
    database: getStringEnv('POSTGRES_DB', 'yeet'),
    host: getStringEnv('POSTGRES_HOST', 'localhost'),
    password: getStringEnv('POSTGRES_PASSWORD', 'password'),
    port: getNumberEnv('POSTGRES_PORT', 5432),
    ssl: getBooleanEnv('POSTGRES_SSL', false),
    username: getStringEnv('POSTGRES_USER', 'onedotone'),
  });
}

function getStringEnv(name: string, fallback: string): string {
  const value = process.env[name];

  if (typeof value !== 'string') {
    return fallback;
  }

  return value;
}

function getNumberEnv(name: string, fallback: number): number {
  const value = process.env[name];

  if (!value) {
    return fallback;
  }

  const parsed = parseInt(value, 10);

  if (Number.isNaN(parsed)) {
    return fallback;
  }

  return parsed;
}

function getBooleanEnv(name: string, fallback: boolean): boolean {
  const value = process.env[name];

  if (!value) {
    return fallback;
  }

  return value === '1' || value.toLowerCase() === 'true';
}
