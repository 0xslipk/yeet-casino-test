import { createHmac } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  createRoundRandom,
  deterministicUuid,
  expectedValue,
  getNumberArg,
  getStringArg,
  loadDefaultEnvFile,
  parseCliArgs,
  parseWeightedDistribution,
  pickWeightedValue,
  summarizeDistribution,
} from './tooling.utils';

interface RunnerUserAggregate {
  bet: number;
  rounds: number;
  win: number;
}

interface RtpReportUserRow {
  currency: string;
  rolled_back_bet: number;
  rolled_back_win: number;
  rounds: number;
  rtp: number | null;
  total_bet: number;
  total_win: number;
  user_id: string;
}

interface RtpUsersResponse {
  items: RtpReportUserRow[];
  total_items: number;
}

interface RtpCasinoResponse {
  currency: string | null;
  rolled_back_bet: number;
  rolled_back_win: number;
  rounds: number;
  rtp: number | null;
  total_bet: number;
  total_win: number;
}

interface RunnerSummary {
  base_url: string;
  completed_at: string;
  config: {
    bet_distribution: string;
    concurrency: number;
    currency: string;
    expected_rtp: number;
    game: string;
    multiplier_distribution: string;
    page_size: number;
    rounds: number;
    seed: number;
    tolerance: number;
    user_prefix: string;
    users: number;
  };
  failed_requests: number;
  insufficient_funds_requests: number;
  latency_ms: {
    avg: number;
    max: number;
    min: number;
    p50: number;
    p90: number;
    p95: number;
  };
  local_rtp: number | null;
  report_consistency: {
    casino_matches_local: boolean;
    casino_matches_per_user_sum: boolean;
  };
  report_rtp: number | null;
  rounds_succeeded: number;
  started_at: string;
  throughput_rps: number;
  tolerance_check_passed: boolean;
  total_bet: number;
  total_duration_ms: number;
  total_win: number;
  user_rtp_distribution: {
    active_users: number;
    max: number;
    mean: number;
    min: number;
    p50: number;
    p90: number;
    p95: number;
    stddev: number;
  };
}

async function run(): Promise<void> {
  loadDefaultEnvFile();

  const args = parseCliArgs(process.argv.slice(2));
  const users = Math.max(1, Math.floor(getNumberArg(args, 'users', 5000)));
  const rounds = Math.max(1, Math.floor(getNumberArg(args, 'rounds', 100000)));
  const concurrency = Math.max(
    1,
    Math.floor(getNumberArg(args, 'concurrency', 50)),
  );
  const seed = Math.floor(getNumberArg(args, 'seed', 20260519));
  const tolerance = Math.max(0, getNumberArg(args, 'tolerance', 0.01));
  const currency = getStringArg(args, 'currency', 'USD');
  const userPrefix = getStringArg(args, 'user-prefix', 'seed-user');
  const pageSize = Math.max(
    1,
    Math.floor(getNumberArg(args, 'page-size', 500)),
  );
  const baseUrl = getStringArg(
    args,
    'base-url',
    process.env.RUNNER_BASE_URL ??
      `http://127.0.0.1:${process.env.PORT ?? '8080'}`,
  ).replace(/\/$/, '');
  const game = getStringArg(args, 'game', 'runner:rtp');
  const hmacSecret = getStringArg(
    args,
    'hmac-secret',
    process.env.HMAC_SHARED_SECRET ?? 'test',
  );
  const summaryPath = resolve(
    process.cwd(),
    getStringArg(args, 'summary-path', 'artifacts/rtp-runner-summary.json'),
  );
  const perUserCsvPathRaw = getStringArg(args, 'per-user-csv', '');
  const perUserCsvPath =
    perUserCsvPathRaw.length > 0
      ? resolve(process.cwd(), perUserCsvPathRaw)
      : null;

  const betDistributionRaw = getStringArg(
    args,
    'bet-distribution',
    '50:0.35,100:0.35,200:0.2,500:0.1',
  );
  const multiplierDistributionRaw = getStringArg(
    args,
    'multiplier-distribution',
    '0:0.2,0.5:0.2,1:0.25,1.5:0.2,2:0.15',
  );
  const betDistribution = parseWeightedDistribution(betDistributionRaw);
  const multiplierDistribution = parseWeightedDistribution(
    multiplierDistributionRaw,
  );
  const expectedRtp = expectedValue(multiplierDistribution);

  const userIds = Array.from({ length: users }, (_, index) => {
    const userNumber = index + 1;
    return `${userPrefix}-${String(userNumber).padStart(6, '0')}`;
  });
  const runId = `${Date.now()}-${seed}`;
  const startDate = new Date();
  const startedAtMs = Date.now();

  let failedRequests = 0;
  let insufficientFundsRequests = 0;
  let completedRounds = 0;
  let totalBet = 0;
  let totalWin = 0;
  let minLatencyMs = Number.POSITIVE_INFINITY;
  let maxLatencyMs = 0;
  const latencySamples: number[] = [];
  const maxLatencySamples = 20000;
  const perUser = new Map<string, RunnerUserAggregate>();

  let nextRoundIndex = 0;
  const worker = async () => {
    while (true) {
      const roundIndex = nextRoundIndex;
      nextRoundIndex += 1;

      if (roundIndex >= rounds) {
        return;
      }

      const roundStart = Date.now();
      const random = createRoundRandom(seed, roundIndex);
      const userIndex = Math.min(
        users - 1,
        Math.floor(random() * Math.max(1, users)),
      );
      const userId = userIds[userIndex];
      const betAmount = Math.max(
        1,
        Math.round(pickWeightedValue(betDistribution, random())),
      );
      const multiplier = pickWeightedValue(multiplierDistribution, random());
      const winAmount = Math.max(0, Math.round(betAmount * multiplier));
      const gameId = `${runId}-${roundIndex}`;
      const actions: Array<Record<string, unknown>> = [
        {
          action: 'bet',
          action_id: deterministicUuid(seed, roundIndex, 'bet'),
          amount: betAmount,
        },
      ];

      if (winAmount > 0) {
        actions.push({
          action: 'win',
          action_id: deterministicUuid(seed, roundIndex, 'win'),
          amount: winAmount,
        });
      }

      const payload = {
        actions,
        currency,
        finished: true,
        game,
        game_id: gameId,
        user_id: userId,
      };

      const response = await signedJsonRequest({
        body: payload,
        method: 'POST',
        secret: hmacSecret,
        url: `${baseUrl}/aggregator/takehome/process`,
      });

      const latency = Date.now() - roundStart;
      minLatencyMs = Math.min(minLatencyMs, latency);
      maxLatencyMs = Math.max(maxLatencyMs, latency);
      if (latencySamples.length < maxLatencySamples) {
        latencySamples.push(latency);
      } else {
        latencySamples[roundIndex % maxLatencySamples] = latency;
      }

      if (response.status >= 200 && response.status < 300) {
        completedRounds += 1;
        totalBet += betAmount;
        totalWin += winAmount;

        const current = perUser.get(userId) ?? { bet: 0, rounds: 0, win: 0 };
        current.bet += betAmount;
        current.rounds += 1;
        current.win += winAmount;
        perUser.set(userId, current);
      } else if (
        response.status === 422 &&
        typeof response.body === 'object' &&
        response.body !== null &&
        Number((response.body as { code?: number }).code) === 100
      ) {
        insufficientFundsRequests += 1;
      } else {
        failedRequests += 1;
        const details = JSON.stringify(response.body);
        throw new Error(
          `unexpected process response status=${response.status} body=${details}`,
        );
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const finishedAtMs = Date.now();
  const endDate = new Date();
  const windowFrom = new Date(startDate.getTime() - 1000).toISOString();
  const windowTo = new Date(endDate.getTime() + 1000).toISOString();
  const casinoReport = await fetchCasinoReport({
    baseUrl,
    currency,
    from: windowFrom,
    secret: hmacSecret,
    to: windowTo,
  });
  const usersReport = await fetchAllUsersReport({
    baseUrl,
    currency,
    from: windowFrom,
    pageSize,
    secret: hmacSecret,
    to: windowTo,
  });

  const activeRtpValues = usersReport
    .filter((row) => row.total_bet > 0 && row.rtp !== null)
    .map((row) => Number(row.rtp));
  const userDistribution = summarizeDistribution(activeRtpValues);
  if (
    userDistribution.count >= 2 &&
    (userDistribution.stddev <= 0 ||
      userDistribution.min === userDistribution.max)
  ) {
    throw new Error('per-user RTP distribution has no variance');
  }

  const sumFromUsers = usersReport.reduce(
    (acc, row) => {
      acc.total_bet += row.total_bet;
      acc.total_win += row.total_win;
      acc.rolled_back_bet += row.rolled_back_bet;
      acc.rolled_back_win += row.rolled_back_win;
      acc.rounds += row.rounds;
      return acc;
    },
    {
      rolled_back_bet: 0,
      rolled_back_win: 0,
      rounds: 0,
      total_bet: 0,
      total_win: 0,
    },
  );

  const localRtp =
    totalBet === 0 ? null : Number((totalWin / totalBet).toFixed(4));
  const reportRtp = casinoReport.rtp;
  const toleranceCheckPassed =
    reportRtp !== null && Math.abs(reportRtp - expectedRtp) <= tolerance;

  if (!toleranceCheckPassed) {
    throw new Error(
      `global RTP ${reportRtp} is outside tolerance ${tolerance} around expected ${expectedRtp}`,
    );
  }

  const reportMatchesUsers =
    casinoReport.total_bet === sumFromUsers.total_bet &&
    casinoReport.total_win === sumFromUsers.total_win &&
    casinoReport.rolled_back_bet === sumFromUsers.rolled_back_bet &&
    casinoReport.rolled_back_win === sumFromUsers.rolled_back_win;

  if (!reportMatchesUsers) {
    throw new Error('casino-wide report does not match summed per-user totals');
  }

  const reportMatchesLocal =
    localRtp !== null &&
    reportRtp !== null &&
    Math.abs(localRtp - reportRtp) <= 0.01;

  const latencySummary = summarizeDistribution(latencySamples);
  const summary: RunnerSummary = {
    base_url: baseUrl,
    completed_at: new Date().toISOString(),
    config: {
      bet_distribution: betDistributionRaw,
      concurrency,
      currency,
      expected_rtp: expectedRtp,
      game,
      multiplier_distribution: multiplierDistributionRaw,
      page_size: pageSize,
      rounds,
      seed,
      tolerance,
      user_prefix: userPrefix,
      users,
    },
    failed_requests: failedRequests,
    insufficient_funds_requests: insufficientFundsRequests,
    latency_ms: {
      avg: latencySummary.mean,
      max: maxLatencyMs,
      min: Number.isFinite(minLatencyMs) ? minLatencyMs : 0,
      p50: latencySummary.p50,
      p90: latencySummary.p90,
      p95: latencySummary.p95,
    },
    local_rtp: localRtp,
    report_consistency: {
      casino_matches_local: reportMatchesLocal,
      casino_matches_per_user_sum: reportMatchesUsers,
    },
    report_rtp: reportRtp,
    rounds_succeeded: completedRounds,
    started_at: startDate.toISOString(),
    throughput_rps:
      completedRounds / Math.max(1, (finishedAtMs - startedAtMs) / 1000),
    tolerance_check_passed: toleranceCheckPassed,
    total_bet: totalBet,
    total_duration_ms: finishedAtMs - startedAtMs,
    total_win: totalWin,
    user_rtp_distribution: {
      active_users: userDistribution.count,
      max: userDistribution.max,
      mean: userDistribution.mean,
      min: userDistribution.min,
      p50: userDistribution.p50,
      p90: userDistribution.p90,
      p95: userDistribution.p95,
      stddev: userDistribution.stddev,
    },
  };

  await mkdir(dirname(summaryPath), { recursive: true });
  await writeFile(summaryPath, JSON.stringify(summary, null, 2), 'utf8');

  if (perUserCsvPath) {
    const header =
      'user_id,currency,rounds,total_bet,total_win,rtp,rolled_back_bet,rolled_back_win';
    const lines = usersReport.map((row) =>
      [
        row.user_id,
        row.currency,
        row.rounds,
        row.total_bet,
        row.total_win,
        row.rtp ?? '',
        row.rolled_back_bet,
        row.rolled_back_win,
      ].join(','),
    );

    await mkdir(dirname(perUserCsvPath), { recursive: true });
    await writeFile(perUserCsvPath, `${header}\n${lines.join('\n')}\n`, 'utf8');
  }

  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

function buildAuthorization(secret: string, rawBody: string): string {
  const signature = createHmac('sha256', secret).update(rawBody).digest('hex');
  return `HMAC-SHA256 ${signature}`;
}

async function fetchAllUsersReport(input: {
  baseUrl: string;
  currency: string;
  from: string;
  pageSize: number;
  secret: string;
  to: string;
}): Promise<RtpReportUserRow[]> {
  let page = 1;
  const items: RtpReportUserRow[] = [];
  let totalItems = Number.POSITIVE_INFINITY;

  while (items.length < totalItems) {
    const url = new URL(`${input.baseUrl}/aggregator/takehome/report/users`);
    url.searchParams.set('from', input.from);
    url.searchParams.set('to', input.to);
    url.searchParams.set('currency', input.currency);
    url.searchParams.set('page', page.toString());
    url.searchParams.set('page_size', input.pageSize.toString());

    const response = await signedJsonRequest({
      method: 'GET',
      secret: input.secret,
      url: url.toString(),
    });

    if (response.status < 200 || response.status >= 300 || !response.body) {
      throw new Error(
        `failed to fetch users report status=${response.status} body=${JSON.stringify(response.body)}`,
      );
    }

    const body = response.body as RtpUsersResponse;
    items.push(...(body.items ?? []));
    totalItems = body.total_items ?? 0;

    if ((body.items ?? []).length === 0) {
      break;
    }

    page += 1;
  }

  return items;
}

async function fetchCasinoReport(input: {
  baseUrl: string;
  currency: string;
  from: string;
  secret: string;
  to: string;
}): Promise<RtpCasinoResponse> {
  const url = new URL(`${input.baseUrl}/aggregator/takehome/report/casino`);
  url.searchParams.set('from', input.from);
  url.searchParams.set('to', input.to);
  url.searchParams.set('currency', input.currency);

  const response = await signedJsonRequest({
    method: 'GET',
    secret: input.secret,
    url: url.toString(),
  });

  if (response.status < 200 || response.status >= 300 || !response.body) {
    throw new Error(
      `failed to fetch casino report status=${response.status} body=${JSON.stringify(response.body)}`,
    );
  }

  return response.body as RtpCasinoResponse;
}

async function signedJsonRequest(input: {
  body?: unknown;
  method: 'GET' | 'POST';
  secret: string;
  url: string;
}): Promise<{ body: unknown; status: number }> {
  const rawBody =
    typeof input.body === 'undefined' ? '' : JSON.stringify(input.body);
  const headers: Record<string, string> = {
    Authorization: buildAuthorization(input.secret, rawBody),
  };

  if (input.method === 'POST') {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(input.url, {
    body: input.method === 'POST' ? rawBody : undefined,
    headers,
    method: input.method,
  });
  const text = await response.text();

  let body: unknown = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
  }

  return {
    body,
    status: response.status,
  };
}

void run();
