import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  getNumberArg,
  getStringArg,
  loadDefaultEnvFile,
  parseCliArgs,
} from './tooling.utils';
import dataSource from '../database/data-source';
import { PlayerWalletEntity } from '../database/entities/player-wallet.entity';

interface SeedSummary {
  batch_size: number;
  created_at: string;
  currency: string;
  initial_balance_minor: number;
  requested_users: number;
  sample_first_user_id: string;
  sample_last_user_id: string;
  start_index: number;
  user_prefix: string;
}

async function run(): Promise<void> {
  loadDefaultEnvFile();

  const args = parseCliArgs(process.argv.slice(2));
  const users = Math.max(1, Math.floor(getNumberArg(args, 'users', 5000)));
  const initialBalanceMinor = Math.max(
    0,
    Math.floor(getNumberArg(args, 'initial-balance', 1_000_000_000)),
  );
  const currency = getStringArg(args, 'currency', 'USD');
  const userPrefix = getStringArg(args, 'user-prefix', 'seed-user');
  const batchSize = Math.max(
    1,
    Math.floor(getNumberArg(args, 'batch-size', 1000)),
  );
  const startIndex = Math.max(
    1,
    Math.floor(getNumberArg(args, 'start-index', 1)),
  );
  const summaryPath = resolve(
    process.cwd(),
    getStringArg(args, 'summary-path', 'artifacts/seed-summary.json'),
  );

  if (!dataSource.isInitialized) {
    await dataSource.initialize();
  }

  try {
    const repository = dataSource.getRepository(PlayerWalletEntity);
    let processed = 0;

    while (processed < users) {
      const nextBatchSize = Math.min(batchSize, users - processed);
      const rows: Array<
        Pick<PlayerWalletEntity, 'balanceMinor' | 'currency' | 'userId'>
      > = [];

      for (let i = 0; i < nextBatchSize; i += 1) {
        const userNumber = startIndex + processed + i;
        const userId = `${userPrefix}-${String(userNumber).padStart(6, '0')}`;

        rows.push({
          balanceMinor: initialBalanceMinor.toString(),
          currency,
          userId,
        });
      }

      await repository.upsert(rows, ['userId', 'currency']);
      processed += nextBatchSize;
    }

    const summary: SeedSummary = {
      batch_size: batchSize,
      created_at: new Date().toISOString(),
      currency,
      initial_balance_minor: initialBalanceMinor,
      requested_users: users,
      sample_first_user_id: `${userPrefix}-${String(startIndex).padStart(6, '0')}`,
      sample_last_user_id: `${userPrefix}-${String(startIndex + users - 1).padStart(6, '0')}`,
      start_index: startIndex,
      user_prefix: userPrefix,
    };

    await mkdir(dirname(summaryPath), { recursive: true });
    await writeFile(summaryPath, JSON.stringify(summary, null, 2), 'utf8');

    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } finally {
    await dataSource.destroy();
  }
}

void run();
