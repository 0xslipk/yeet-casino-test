import { execFile } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Client as PgClient } from 'pg';
import {
  CliArgs,
  createRoundRandom,
  deterministicUuid,
  getNumberArg,
  getStringArg,
  loadDefaultEnvFile,
  parseCliArgs,
  parseWeightedDistribution,
  pickWeightedValue,
} from './tooling.utils';

type BenchmarkActionType = 'bet' | 'win';

interface BenchmarkAction {
  action: BenchmarkActionType;
  action_id: string;
  amount: number;
}

interface BenchmarkPayload {
  actions: BenchmarkAction[];
  currency: string;
  finished: true;
  game: string;
  game_id: string;
  user_id: string;
}

interface BenchmarkProfile {
  connections: number;
  currency: string;
  game: string;
  initialBalanceMinor: number;
  maxErrorRate: number;
  monitorIntervalMs: number;
  replayEvery: number;
  rounds: number;
  timeoutSeconds: number;
  userPrefix: string;
  users: number;
}

interface BenchmarkConfig extends BenchmarkProfile {
  baseUrl: string;
  betDistributionRaw: string;
  hmacSecret: string;
  label: string;
  multiplierDistributionRaw: string;
  profile: string;
  seed: number;
  skipDbCpu: boolean;
  skipSeed: boolean;
  summaryPath: string;
}

interface NumericSummary {
  avg: number;
  max: number;
  min: number;
  p50: number;
  p95: number;
  p99: number;
  sample_count: number;
}

interface DatabaseSnapshot {
  blks_hit: number;
  blks_read: number;
  temp_bytes: number;
  temp_files: number;
  tup_deleted: number;
  tup_inserted: number;
  tup_updated: number;
  xact_commit: number;
  xact_rollback: number;
}

interface TableAccessStat {
  idx_scan: number;
  n_dead_tup: number;
  n_live_tup: number;
  seq_scan: number;
  table_name: string;
}

interface TableSizeStat {
  index_bytes: number;
  table_bytes: number;
  table_name: string;
  total_bytes: number;
}

interface SlowQueryStat {
  query_age_ms: number;
  query_excerpt: string;
  state: string;
  wait_event: string | null;
  wait_event_type: string | null;
}

interface RuntimeObservation {
  dbCpuSamples: number[];
  lockWaitSamplesMs: number[];
  waitingSessionSamples: number[];
}

interface AutocannonRequest {
  body?: string;
  headers?: Record<string, string>;
  method?: string;
  path?: string;
  setupRequest?: (
    request: AutocannonRequest,
    context: Record<string, unknown>,
  ) => AutocannonRequest | null;
}

interface AutocannonOptions {
  amount: number;
  connections: number;
  method: 'POST';
  requests: AutocannonRequest[];
  timeout: number;
  url: string;
}

interface AutocannonHistogram {
  average: number;
  total: number;
}

interface AutocannonResult {
  duration: number;
  errors: number;
  latency: AutocannonHistogram;
  non2xx: number;
  requests: AutocannonHistogram;
  timeouts: number;
}

interface AutocannonInstance {
  on(
    event: 'done',
    listener: (result: AutocannonResult) => void,
  ): AutocannonInstance;
  on(event: 'error', listener: (error: Error) => void): AutocannonInstance;
  on(
    event: 'response',
    listener: (
      client: unknown,
      statusCode: number,
      resBytes: number,
      responseTime: number,
    ) => void,
  ): AutocannonInstance;
}

type AutocannonEntry = (options: AutocannonOptions) => AutocannonInstance;

interface BenchmarkSummary {
  completed_at: string;
  config: {
    base_url: string;
    bet_distribution: string;
    connections: number;
    currency: string;
    game: string;
    label: string;
    max_error_rate: number;
    monitor_interval_ms: number;
    multiplier_distribution: string;
    profile: string;
    replay_every: number;
    rounds: number;
    seed: number;
    timeout_seconds: number;
    user_prefix: string;
    users: number;
  };
  db_metrics: {
    cpu_percent: NumericSummary;
    diagnostics_path: string;
    lock_wait_ms: NumericSummary;
    pg_stat_database_delta: DatabaseSnapshot;
    waiting_sessions: NumericSummary;
  };
  request_metrics: {
    duration_seconds: number;
    error_rate: number;
    errors: number;
    latency_ms: NumericSummary;
    non_2xx: number;
    req_per_sec: number;
    rounds_sent: number;
    rounds_target: number;
    status_codes: Record<string, number>;
    timeouts: number;
  };
  started_at: string;
}

const PROFILES: Record<string, BenchmarkProfile> = {
  'phase8-report': {
    connections: 100,
    currency: 'USD',
    game: 'benchmark:process',
    initialBalanceMinor: 2_000_000_000,
    maxErrorRate: 0.01,
    monitorIntervalMs: 1000,
    replayEvery: 20,
    rounds: 200_000,
    timeoutSeconds: 30,
    userPrefix: 'seed-user',
    users: 5000,
  },
  'phase8-scale': {
    connections: 200,
    currency: 'USD',
    game: 'benchmark:process',
    initialBalanceMinor: 5_000_000_000,
    maxErrorRate: 0.01,
    monitorIntervalMs: 1000,
    replayEvery: 20,
    rounds: 1_000_000,
    timeoutSeconds: 30,
    userPrefix: 'seed-user',
    users: 10_000,
  },
};

const execFileAsync = promisify(execFile);

async function run(): Promise<void> {
  loadDefaultEnvFile();

  const args = parseCliArgs(process.argv.slice(2));
  const config = resolveConfig(args);
  const diagnosticsPath = resolve(
    process.cwd(),
    `artifacts/benchmarks/process-benchmark-${config.label}-db-diagnostics.json`,
  );

  if (!config.skipSeed) {
    await runSeedCommand(config);
  }

  const pgClient = new PgClient({
    database: process.env.POSTGRES_DB ?? 'yeet',
    host: process.env.POSTGRES_HOST ?? 'localhost',
    password: process.env.POSTGRES_PASSWORD ?? 'password',
    port: getEnvNumber('POSTGRES_PORT', 5432),
    user: process.env.POSTGRES_USER ?? 'onedotone',
  });

  await pgClient.connect();

  try {
    const beforeStats = await fetchDatabaseSnapshot(pgClient);
    const runtimeMonitor = await startRuntimeMonitor(
      pgClient,
      config.monitorIntervalMs,
      config.skipDbCpu,
    );

    const startedAt = new Date().toISOString();
    const startedAtMs = Date.now();

    const runResult = await runAutocannonBenchmark(config);
    const finishedAtMs = Date.now();
    const finishedAt = new Date().toISOString();

    const runtime = await runtimeMonitor.stop();
    const afterStats = await fetchDatabaseSnapshot(pgClient);
    const dbDelta = diffDatabaseSnapshot(beforeStats, afterStats);

    const diagnostics = {
      captured_at: finishedAt,
      runtime_observation: {
        db_cpu_percent_samples: runtime.dbCpuSamples,
        lock_wait_ms_samples: runtime.lockWaitSamplesMs,
        waiting_session_samples: runtime.waitingSessionSamples,
      },
      slow_queries: await fetchSlowQueries(pgClient),
      table_access: await fetchTableAccessStats(pgClient),
      table_sizes: await fetchTableSizeStats(pgClient),
    };

    await mkdir(dirname(diagnosticsPath), { recursive: true });
    await writeFile(
      diagnosticsPath,
      JSON.stringify(diagnostics, null, 2),
      'utf8',
    );

    const totalRequests =
      runResult.totalResponses > 0
        ? runResult.totalResponses
        : Math.max(0, Math.round(runResult.result.requests.total));
    const non2xx =
      runResult.non2xxResponses > 0
        ? runResult.non2xxResponses
        : Math.max(0, Math.round(runResult.result.non2xx));
    const errors = Math.max(0, Math.round(runResult.result.errors));
    const timeouts = Math.max(0, Math.round(runResult.result.timeouts));
    const attemptedRequests = Math.max(config.rounds, totalRequests);
    const errorCount = Math.min(attemptedRequests, non2xx + errors + timeouts);
    const errorRate =
      attemptedRequests === 0 ? 0 : errorCount / attemptedRequests;

    const summary: BenchmarkSummary = {
      completed_at: finishedAt,
      config: {
        base_url: config.baseUrl,
        bet_distribution: config.betDistributionRaw,
        connections: config.connections,
        currency: config.currency,
        game: config.game,
        label: config.label,
        max_error_rate: config.maxErrorRate,
        monitor_interval_ms: config.monitorIntervalMs,
        multiplier_distribution: config.multiplierDistributionRaw,
        profile: config.profile,
        replay_every: config.replayEvery,
        rounds: config.rounds,
        seed: config.seed,
        timeout_seconds: config.timeoutSeconds,
        user_prefix: config.userPrefix,
        users: config.users,
      },
      db_metrics: {
        cpu_percent: summarizeNumeric(runtime.dbCpuSamples),
        diagnostics_path: diagnosticsPath,
        lock_wait_ms: summarizeNumeric(runtime.lockWaitSamplesMs),
        pg_stat_database_delta: dbDelta,
        waiting_sessions: summarizeNumeric(runtime.waitingSessionSamples),
      },
      request_metrics: {
        duration_seconds: Math.max(0.001, (finishedAtMs - startedAtMs) / 1000),
        error_rate: errorRate,
        errors,
        latency_ms: summarizeNumeric(runResult.latencySamplesMs),
        non_2xx: non2xx,
        req_per_sec:
          totalRequests / Math.max(0.001, (finishedAtMs - startedAtMs) / 1000),
        rounds_sent: totalRequests,
        rounds_target: config.rounds,
        status_codes: runResult.statusCodeCounts,
        timeouts,
      },
      started_at: startedAt,
    };

    await mkdir(dirname(config.summaryPath), { recursive: true });
    await writeFile(
      config.summaryPath,
      JSON.stringify(summary, null, 2),
      'utf8',
    );

    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);

    if (errorRate > config.maxErrorRate) {
      throw new Error(
        `error_rate ${errorRate.toFixed(4)} exceeded max_error_rate ${config.maxErrorRate.toFixed(4)}`,
      );
    }
  } finally {
    await pgClient.end();
  }
}

function resolveConfig(args: CliArgs): BenchmarkConfig {
  const requestedProfile = getStringArg(args, 'profile', 'phase8-report');
  const profile = PROFILES[requestedProfile];

  if (!profile) {
    const available = Object.keys(PROFILES).sort().join(', ');
    throw new Error(
      `unknown profile "${requestedProfile}"; available: ${available}`,
    );
  }

  const label = getStringArg(
    args,
    'label',
    `${requestedProfile}-${Date.now()}`,
  );

  return {
    baseUrl: getStringArg(
      args,
      'base-url',
      `http://127.0.0.1:${process.env.PORT ?? '8080'}`,
    ).replace(/\/$/, ''),
    betDistributionRaw: getStringArg(
      args,
      'bet-distribution',
      '50:0.35,100:0.35,200:0.2,500:0.1',
    ),
    connections: Math.max(
      1,
      Math.floor(getNumberArg(args, 'connections', profile.connections)),
    ),
    currency: getStringArg(args, 'currency', profile.currency),
    game: getStringArg(args, 'game', profile.game),
    hmacSecret: getStringArg(
      args,
      'hmac-secret',
      process.env.HMAC_SHARED_SECRET ?? 'test',
    ),
    initialBalanceMinor: Math.max(
      0,
      Math.floor(
        getNumberArg(args, 'initial-balance', profile.initialBalanceMinor),
      ),
    ),
    label,
    maxErrorRate: Math.max(
      0,
      getNumberArg(args, 'max-error-rate', profile.maxErrorRate),
    ),
    monitorIntervalMs: Math.max(
      250,
      Math.floor(
        getNumberArg(args, 'monitor-interval-ms', profile.monitorIntervalMs),
      ),
    ),
    multiplierDistributionRaw: getStringArg(
      args,
      'multiplier-distribution',
      '0:0.2,0.5:0.2,1:0.25,1.5:0.2,2:0.15',
    ),
    profile: requestedProfile,
    replayEvery: Math.max(
      0,
      Math.floor(getNumberArg(args, 'replay-every', profile.replayEvery)),
    ),
    rounds: Math.max(
      1,
      Math.floor(getNumberArg(args, 'rounds', profile.rounds)),
    ),
    seed: Math.floor(getNumberArg(args, 'seed', 20260520)),
    skipDbCpu: getBooleanArg(args, 'skip-db-cpu', false),
    skipSeed: getBooleanArg(args, 'skip-seed', false),
    summaryPath: resolve(
      process.cwd(),
      getStringArg(
        args,
        'summary-path',
        `artifacts/benchmarks/process-benchmark-${label}.json`,
      ),
    ),
    timeoutSeconds: Math.max(
      1,
      Math.floor(getNumberArg(args, 'timeout-seconds', profile.timeoutSeconds)),
    ),
    userPrefix: getStringArg(args, 'user-prefix', profile.userPrefix),
    users: Math.max(1, Math.floor(getNumberArg(args, 'users', profile.users))),
  };
}

async function runSeedCommand(config: BenchmarkConfig): Promise<void> {
  await runCommand('npm', [
    'run',
    'seed:users',
    '--',
    `--users=${config.users}`,
    `--currency=${config.currency}`,
    `--initial-balance=${config.initialBalanceMinor}`,
    `--user-prefix=${config.userPrefix}`,
    `--summary-path=artifacts/benchmarks/process-benchmark-${config.label}-seed-summary.json`,
  ]);
}

async function runAutocannonBenchmark(config: BenchmarkConfig): Promise<{
  latencySamplesMs: number[];
  non2xxResponses: number;
  result: AutocannonResult;
  statusCodeCounts: Record<string, number>;
  totalResponses: number;
}> {
  const betDistribution = parseWeightedDistribution(config.betDistributionRaw);
  const multiplierDistribution = parseWeightedDistribution(
    config.multiplierDistributionRaw,
  );
  const userIds = Array.from({ length: config.users }, (_, index) => {
    const userNumber = index + 1;
    return `${config.userPrefix}-${String(userNumber).padStart(6, '0')}`;
  });

  const runId = `${config.label}-${config.seed}`;
  let requestIndex = 0;

  const statusCodeCounter = new Map<number, number>();
  const latencySamplesMs: number[] = [];

  const autocannon = await loadAutocannon();
  const instance = autocannon({
    amount: config.rounds,
    connections: config.connections,
    method: 'POST',
    requests: [
      {
        method: 'POST',
        path: '/aggregator/takehome/process',
        setupRequest: (request) => {
          const current = requestIndex;
          requestIndex += 1;

          const sourceIndex =
            config.replayEvery > 0 &&
            current > 0 &&
            current % config.replayEvery === 0
              ? current - 1
              : current;
          const payload = buildPayload({
            betDistribution,
            currency: config.currency,
            game: config.game,
            multiplierDistribution,
            runId,
            roundIndex: sourceIndex,
            seed: config.seed,
            userIds,
          });
          const idempotencyKey = deterministicUuid(
            config.seed,
            sourceIndex,
            'idempotency',
          );

          const body = JSON.stringify(payload);
          request.body = body;
          request.headers = {
            authorization: buildAuthorization(config.hmacSecret, body),
            'content-type': 'application/json',
            'idempotency-key': idempotencyKey,
          };
          request.method = 'POST';
          request.path = '/aggregator/takehome/process';

          return request;
        },
      },
    ],
    timeout: config.timeoutSeconds,
    url: config.baseUrl,
  });

  instance.on('response', (_client, statusCode, _resBytes, responseTime) => {
    statusCodeCounter.set(
      statusCode,
      (statusCodeCounter.get(statusCode) ?? 0) + 1,
    );
    latencySamplesMs.push(responseTime);
  });

  const result = await new Promise<AutocannonResult>((resolve, reject) => {
    instance.on('done', (finalResult) => resolve(finalResult));
    instance.on('error', (error) => reject(error));
  });

  const statusCodeCounts = Object.fromEntries(
    Array.from(statusCodeCounter.entries())
      .sort(([a], [b]) => a - b)
      .map(([statusCode, count]) => [statusCode.toString(), count]),
  );

  const non2xxResponses = Array.from(statusCodeCounter.entries()).reduce(
    (sum, [statusCode, count]) => {
      if (statusCode >= 200 && statusCode < 300) {
        return sum;
      }

      return sum + count;
    },
    0,
  );

  const totalResponses = Array.from(statusCodeCounter.values()).reduce(
    (sum, count) => sum + count,
    0,
  );

  return {
    latencySamplesMs,
    non2xxResponses,
    result,
    statusCodeCounts,
    totalResponses,
  };
}

function buildPayload(input: {
  betDistribution: ReturnType<typeof parseWeightedDistribution>;
  currency: string;
  game: string;
  multiplierDistribution: ReturnType<typeof parseWeightedDistribution>;
  roundIndex: number;
  runId: string;
  seed: number;
  userIds: string[];
}): BenchmarkPayload {
  const random = createRoundRandom(input.seed, input.roundIndex);
  const userIndex = Math.min(
    input.userIds.length - 1,
    Math.floor(random() * Math.max(1, input.userIds.length)),
  );
  const userId = input.userIds[userIndex];

  const betAmount = Math.max(
    1,
    Math.round(pickWeightedValue(input.betDistribution, random())),
  );
  const multiplier = pickWeightedValue(input.multiplierDistribution, random());
  const winAmount = Math.max(0, Math.round(betAmount * multiplier));

  const actions: BenchmarkAction[] = [
    {
      action: 'bet',
      action_id: deterministicUuid(input.seed, input.roundIndex, 'bet'),
      amount: betAmount,
    },
  ];

  if (winAmount > 0) {
    actions.push({
      action: 'win',
      action_id: deterministicUuid(input.seed, input.roundIndex, 'win'),
      amount: winAmount,
    });
  }

  return {
    actions,
    currency: input.currency,
    finished: true,
    game: input.game,
    game_id: `${input.runId}-${input.roundIndex}`,
    user_id: userId,
  };
}

async function startRuntimeMonitor(
  pgClient: PgClient,
  monitorIntervalMs: number,
  skipDbCpu: boolean,
): Promise<{
  stop: () => Promise<RuntimeObservation>;
}> {
  const lockWaitSamplesMs: number[] = [];
  const waitingSessionSamples: number[] = [];
  const dbCpuSamples: number[] = [];

  let polling = false;
  let stopped = false;
  let postgresContainer: string | null = null;

  if (!skipDbCpu) {
    postgresContainer = await findPostgresContainerName();
  }

  const poll = async (): Promise<void> => {
    if (polling || stopped) {
      return;
    }

    polling = true;

    try {
      const lockSample = await fetchLockWaitSample(pgClient);
      waitingSessionSamples.push(lockSample.waitingSessions);
      lockWaitSamplesMs.push(lockSample.maxLockWaitMs);

      if (postgresContainer) {
        const cpu = await fetchContainerCpuPercent(postgresContainer);

        if (typeof cpu === 'number' && Number.isFinite(cpu)) {
          dbCpuSamples.push(cpu);
        }
      }
    } finally {
      polling = false;
    }
  };

  await poll();
  const timer = setInterval(() => {
    void poll();
  }, monitorIntervalMs);

  return {
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      await poll();

      return {
        dbCpuSamples,
        lockWaitSamplesMs,
        waitingSessionSamples,
      };
    },
  };
}

async function fetchLockWaitSample(pgClient: PgClient): Promise<{
  maxLockWaitMs: number;
  waitingSessions: number;
}> {
  const result = await pgClient.query<{
    max_lock_wait_ms: string;
    waiting_sessions: string;
  }>(
    `
      SELECT
        COUNT(*) FILTER (WHERE wait_event_type = 'Lock')::text AS waiting_sessions,
        COALESCE(
          MAX(EXTRACT(EPOCH FROM now() - query_start) * 1000)
            FILTER (WHERE wait_event_type = 'Lock'),
          0
        )::text AS max_lock_wait_ms
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
    `,
  );

  const row = result.rows[0];

  return {
    maxLockWaitMs: toNumber(row?.max_lock_wait_ms),
    waitingSessions: toNumber(row?.waiting_sessions),
  };
}

async function fetchDatabaseSnapshot(
  pgClient: PgClient,
): Promise<DatabaseSnapshot> {
  const result = await pgClient.query<{
    blks_hit: string;
    blks_read: string;
    temp_bytes: string;
    temp_files: string;
    tup_deleted: string;
    tup_inserted: string;
    tup_updated: string;
    xact_commit: string;
    xact_rollback: string;
  }>(
    `
      SELECT
        xact_commit::text,
        xact_rollback::text,
        tup_inserted::text,
        tup_updated::text,
        tup_deleted::text,
        blks_read::text,
        blks_hit::text,
        temp_files::text,
        temp_bytes::text
      FROM pg_stat_database
      WHERE datname = current_database()
    `,
  );

  const row = result.rows[0];

  return {
    blks_hit: toNumber(row?.blks_hit),
    blks_read: toNumber(row?.blks_read),
    temp_bytes: toNumber(row?.temp_bytes),
    temp_files: toNumber(row?.temp_files),
    tup_deleted: toNumber(row?.tup_deleted),
    tup_inserted: toNumber(row?.tup_inserted),
    tup_updated: toNumber(row?.tup_updated),
    xact_commit: toNumber(row?.xact_commit),
    xact_rollback: toNumber(row?.xact_rollback),
  };
}

function diffDatabaseSnapshot(
  beforeStats: DatabaseSnapshot,
  afterStats: DatabaseSnapshot,
): DatabaseSnapshot {
  return {
    blks_hit: Math.max(0, afterStats.blks_hit - beforeStats.blks_hit),
    blks_read: Math.max(0, afterStats.blks_read - beforeStats.blks_read),
    temp_bytes: Math.max(0, afterStats.temp_bytes - beforeStats.temp_bytes),
    temp_files: Math.max(0, afterStats.temp_files - beforeStats.temp_files),
    tup_deleted: Math.max(0, afterStats.tup_deleted - beforeStats.tup_deleted),
    tup_inserted: Math.max(
      0,
      afterStats.tup_inserted - beforeStats.tup_inserted,
    ),
    tup_updated: Math.max(0, afterStats.tup_updated - beforeStats.tup_updated),
    xact_commit: Math.max(0, afterStats.xact_commit - beforeStats.xact_commit),
    xact_rollback: Math.max(
      0,
      afterStats.xact_rollback - beforeStats.xact_rollback,
    ),
  };
}

async function fetchTableAccessStats(
  pgClient: PgClient,
): Promise<TableAccessStat[]> {
  const result = await pgClient.query<{
    idx_scan: string;
    n_dead_tup: string;
    n_live_tup: string;
    seq_scan: string;
    table_name: string;
  }>(
    `
      SELECT
        relname AS table_name,
        seq_scan::text,
        idx_scan::text,
        n_live_tup::text,
        n_dead_tup::text
      FROM pg_stat_user_tables
      ORDER BY seq_scan DESC, n_dead_tup DESC
      LIMIT 10
    `,
  );

  return result.rows.map(
    (row: {
      idx_scan: string;
      n_dead_tup: string;
      n_live_tup: string;
      seq_scan: string;
      table_name: string;
    }) => ({
      idx_scan: toNumber(row.idx_scan),
      n_dead_tup: toNumber(row.n_dead_tup),
      n_live_tup: toNumber(row.n_live_tup),
      seq_scan: toNumber(row.seq_scan),
      table_name: row.table_name,
    }),
  );
}

async function fetchTableSizeStats(
  pgClient: PgClient,
): Promise<TableSizeStat[]> {
  const result = await pgClient.query<{
    index_bytes: string;
    table_bytes: string;
    table_name: string;
    total_bytes: string;
  }>(
    `
      SELECT
        relname AS table_name,
        pg_total_relation_size(relid)::text AS total_bytes,
        pg_relation_size(relid)::text AS table_bytes,
        pg_indexes_size(relid)::text AS index_bytes
      FROM pg_catalog.pg_statio_user_tables
      ORDER BY pg_total_relation_size(relid) DESC
      LIMIT 10
    `,
  );

  return result.rows.map(
    (row: {
      index_bytes: string;
      table_bytes: string;
      table_name: string;
      total_bytes: string;
    }) => ({
      index_bytes: toNumber(row.index_bytes),
      table_bytes: toNumber(row.table_bytes),
      table_name: row.table_name,
      total_bytes: toNumber(row.total_bytes),
    }),
  );
}

async function fetchSlowQueries(pgClient: PgClient): Promise<SlowQueryStat[]> {
  const result = await pgClient.query<{
    query_age_ms: string;
    query_excerpt: string;
    state: string;
    wait_event: string | null;
    wait_event_type: string | null;
  }>(
    `
      SELECT
        state,
        wait_event_type,
        wait_event,
        EXTRACT(EPOCH FROM now() - query_start) * 1000 AS query_age_ms,
        left(regexp_replace(query, '\\s+', ' ', 'g'), 240) AS query_excerpt
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND state <> 'idle'
      ORDER BY query_age_ms DESC
      LIMIT 10
    `,
  );

  return result.rows.map(
    (row: {
      query_age_ms: string;
      query_excerpt: string;
      state: string;
      wait_event: string | null;
      wait_event_type: string | null;
    }) => ({
      query_age_ms: Number(row.query_age_ms),
      query_excerpt: row.query_excerpt,
      state: row.state,
      wait_event: row.wait_event,
      wait_event_type: row.wait_event_type,
    }),
  );
}

async function findPostgresContainerName(): Promise<string | null> {
  try {
    const stdout = await runCommand('docker', [
      'ps',
      '--filter',
      'label=com.docker.compose.service=postgres',
      '--format',
      '{{.Names}}',
    ]);

    const names = stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    return names[0] ?? null;
  } catch {
    return null;
  }
}

async function fetchContainerCpuPercent(
  containerName: string,
): Promise<number | null> {
  try {
    const stdout = await runCommand('docker', [
      'stats',
      '--no-stream',
      '--format',
      '{{.CPUPerc}}',
      containerName,
    ]);
    const raw = stdout.trim();

    if (raw.length === 0) {
      return null;
    }

    const value = Number(raw.replace('%', ''));

    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function summarizeNumeric(values: number[]): NumericSummary {
  if (values.length === 0) {
    return {
      avg: 0,
      max: 0,
      min: 0,
      p50: 0,
      p95: 0,
      p99: 0,
      sample_count: 0,
    };
  }

  const sorted = [...values].sort((a, b) => a - b);
  const total = values.reduce((sum, value) => sum + value, 0);

  return {
    avg: total / values.length,
    max: sorted[sorted.length - 1],
    min: sorted[0],
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    sample_count: values.length,
  };
}

function percentile(sorted: number[], percentileValue: number): number {
  if (sorted.length === 0) {
    return 0;
  }

  const rank = (percentileValue / 100) * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);

  if (lower === upper) {
    return sorted[lower];
  }

  const weight = rank - lower;

  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function buildAuthorization(secret: string, body: string): string {
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  return `HMAC-SHA256 ${signature}`;
}

function getBooleanArg(args: CliArgs, key: string, fallback: boolean): boolean {
  const raw = args[key];

  if (typeof raw !== 'string') {
    return fallback;
  }

  if (raw === '1' || raw === 'true') {
    return true;
  }

  if (raw === '0' || raw === 'false') {
    return false;
  }

  return fallback;
}

function getEnvNumber(name: string, fallback: number): number {
  const value = process.env[name];

  if (!value) {
    return fallback;
  }

  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return parsed;
}

function toNumber(raw: string | null | undefined): number {
  if (!raw) {
    return 0;
  }

  const value = Number(raw);

  return Number.isFinite(value) ? value : 0;
}

async function runCommand(command: string, args: string[]): Promise<string> {
  const result = await execFileAsync(command, args, {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
  });

  return typeof result.stdout === 'string'
    ? result.stdout
    : (result.stdout as any).toString('utf8');
}

async function loadAutocannon(): Promise<AutocannonEntry> {
  const imported = (await import('autocannon')) as {
    default?: unknown;
  };
  const maybeFn = imported.default || imported;

  if (typeof maybeFn !== 'function') {
    throw new Error(
      'autocannon module did not expose a callable default export',
    );
  }

  return maybeFn as AutocannonEntry;
}

void run();
