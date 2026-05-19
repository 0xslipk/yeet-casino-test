import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export interface CliArgs {
  _: string[];
  [key: string]: string | string[];
}

export interface WeightedDistributionItem {
  cumulative: number;
  value: number;
  weight: number;
}

export interface DistributionSummary {
  count: number;
  max: number;
  mean: number;
  min: number;
  p50: number;
  p90: number;
  p95: number;
  stddev: number;
}

export function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    _: [],
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }

    const withoutPrefix = token.slice(2);
    const equalIndex = withoutPrefix.indexOf('=');

    if (equalIndex >= 0) {
      const key = withoutPrefix.slice(0, equalIndex);
      const value = withoutPrefix.slice(equalIndex + 1);
      args[key] = value;
      continue;
    }

    const key = withoutPrefix;
    const next = argv[i + 1];

    if (!next || next.startsWith('--')) {
      args[key] = 'true';
      continue;
    }

    args[key] = next;
    i += 1;
  }

  return args;
}

export function getNumberArg(
  args: CliArgs,
  key: string,
  fallback: number,
): number {
  const raw = args[key];

  if (typeof raw !== 'string') {
    return fallback;
  }

  const value = Number(raw);

  if (!Number.isFinite(value)) {
    return fallback;
  }

  return value;
}

export function getStringArg(
  args: CliArgs,
  key: string,
  fallback: string,
): string {
  const raw = args[key];

  if (typeof raw !== 'string' || raw.length === 0) {
    return fallback;
  }

  return raw;
}

export function loadDefaultEnvFile(): void {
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

export function parseWeightedDistribution(
  raw: string,
): WeightedDistributionItem[] {
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (parts.length === 0) {
    throw new Error('weighted distribution cannot be empty');
  }

  const parsed = parts.map((part) => {
    const [valueRaw, weightRaw] = part.split(':');

    if (!valueRaw || !weightRaw) {
      throw new Error(`invalid distribution item: ${part}`);
    }

    const value = Number(valueRaw);
    const weight = Number(weightRaw);

    if (!Number.isFinite(value) || !Number.isFinite(weight) || weight <= 0) {
      throw new Error(`invalid distribution value or weight: ${part}`);
    }

    return { value, weight };
  });

  const totalWeight = parsed.reduce((sum, item) => sum + item.weight, 0);
  let cumulative = 0;

  return parsed.map((item, index) => {
    cumulative += item.weight / totalWeight;

    if (index === parsed.length - 1) {
      cumulative = 1;
    }

    return {
      cumulative,
      value: item.value,
      weight: item.weight / totalWeight,
    };
  });
}

export function pickWeightedValue(
  distribution: WeightedDistributionItem[],
  random01: number,
): number {
  for (const item of distribution) {
    if (random01 <= item.cumulative) {
      return item.value;
    }
  }

  return distribution[distribution.length - 1].value;
}

export function expectedValue(
  distribution: WeightedDistributionItem[],
): number {
  return distribution.reduce((sum, item) => sum + item.value * item.weight, 0);
}

export function createRoundRandom(
  seed: number,
  roundIndex: number,
): () => number {
  let state = (seed ^ Math.imul(roundIndex + 1, 0x9e3779b9)) >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function deterministicUuid(
  seed: number,
  roundIndex: number,
  label: string,
): string {
  const raw = createHash('sha256')
    .update(`${seed}:${roundIndex}:${label}`)
    .digest('hex')
    .slice(0, 32)
    .split('');

  raw[12] = '4';

  const variantNibble = Number.parseInt(raw[16], 16);
  raw[16] = ((variantNibble & 0x3) | 0x8).toString(16);

  const hex = raw.join('');

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function summarizeDistribution(values: number[]): DistributionSummary {
  if (values.length === 0) {
    return {
      count: 0,
      max: 0,
      mean: 0,
      min: 0,
      p50: 0,
      p90: 0,
      p95: 0,
      stddev: 0,
    };
  }

  const sorted = [...values].sort((a, b) => a - b);
  const sum = values.reduce((acc, value) => acc + value, 0);
  const mean = sum / values.length;
  const variance =
    values.reduce((acc, value) => {
      const delta = value - mean;
      return acc + delta * delta;
    }, 0) / values.length;

  return {
    count: values.length,
    max: sorted[sorted.length - 1],
    mean,
    min: sorted[0],
    p50: percentile(sorted, 50),
    p90: percentile(sorted, 90),
    p95: percentile(sorted, 95),
    stddev: Math.sqrt(variance),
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
