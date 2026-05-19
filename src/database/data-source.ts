import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';
import { createDatabaseOptionsFromEnv } from './database.config';

loadEnvironmentFile();

const dataSource = new DataSource(createDatabaseOptionsFromEnv());

export default dataSource;

function loadEnvironmentFile(): void {
  const envFileName =
    process.env.NODE_ENV === 'test'
      ? '.env.test'
      : (process.env.ENV_FILE ?? '.env');
  const envPath = resolve(process.cwd(), envFileName);

  if (!existsSync(envPath)) {
    return;
  }

  process.loadEnvFile(envPath);
}
