# Yeet Casino Test

NestJS + Fastify backend for the bet processor take-home. It supports authenticated action processing (`bet`, `win`, `rollback`) and RTP reporting endpoints, plus load tooling for seed, simulation, and benchmarks.

## Prerequisites

- Node.js `^22.x || >=24.x`
- npm
- Docker Desktop (or Docker Engine + Compose)

## Fresh Clone Quickstart

1. Install dependencies:

```sh
npm ci
```

2. Create environment file:

```sh
cp .env.sample .env
```

3. Start API + Postgres with one command:

```sh
npm run start:dockers
```

If host ports are already in use, override them for the compose run:

```sh
BACKEND_PORT=8081 POSTGRES_PORT=5433 npm run start:dockers
```

4. Verify health and docs:

```sh
curl http://127.0.0.1:8080/ping
open http://127.0.0.1:8080/docs
```

If `BACKEND_PORT` is overridden, replace `8080` with that value.

5. View logs / stop stack:

```sh
npm run backend:logs
npm run down:dockers
```

Notes:

- `npm run start:dockers` brings up both `backend` and `postgres` from [docker-compose.yaml](docker-compose.yaml).
- The backend container is pinned to `POSTGRES_HOST=postgres` in compose so it resolves the DB service correctly.

## Environment Variables

`.env.sample` includes all required values:

- `NODE_ENV`
- `PORT`
- `LOG_NAME`
- `LOG_LEVEL`
- `IDEMPOTENCY_TTL_MS`
- `IDEMPOTENCY_LOCK_TTL_MS`
- `HMAC_SHARED_SECRET`
- `POSTGRES_HOST`
- `POSTGRES_DB`
- `POSTGRES_PORT`
- `POSTGRES_USER`
- `POSTGRES_PASSWORD`

## API Design And Routes

Base behavior:

- All protected endpoints require HMAC using `Authorization: HMAC-SHA256 <hex>`.
- `GET /ping` is public (auth skipped).
- Swagger/OpenAPI docs are served at `/docs`.

Routes:

- `GET /ping`: Liveness endpoint, returns `pong`.
- `POST /aggregator/takehome/process`: Process balance lookup or action list (`bet`, `win`, `rollback`) atomically.
- `GET /aggregator/takehome/report/users`: Per-user RTP report for `[from, to]` window, paginated.
- `GET /aggregator/takehome/report/casino`: Casino-wide RTP aggregate for `[from, to]` window.

`/aggregator/takehome/process` behaviors:

- With no `actions`, returns current `balance` only.
- With actions, processes in request order under a DB transaction.
- Insufficient funds returns HTTP `422` with:

```json
{
  "code": 100,
  "message": "Player has not enough funds to process an action"
}
```

Report query parameters:

- `from` (ISO8601, required)
- `to` (ISO8601, required)
- `currency` (optional)
- `page` (optional, default `1`)
- `page_size` (optional, default `100`, max `500`)

## HMAC Signing

For protected endpoints, signature is computed over the exact raw request body bytes.

Header format:

```txt
Authorization: HMAC-SHA256 <hex_sha256_hmac>
```

Example (`POST /aggregator/takehome/process`) using OpenSSL:

```sh
BODY='{"user_id":"seed-user-000001","currency":"USD","game":"acceptance:test"}'
SIGNATURE=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "test" -binary | xxd -p -c 256)

curl -X POST "http://127.0.0.1:8080/aggregator/takehome/process" \
  -H "Content-Type: application/json" \
  -H "Authorization: HMAC-SHA256 $SIGNATURE" \
  --data "$BODY"
```

For GET endpoints with no body, sign an empty payload:

```sh
SIGNATURE=$(printf '' | openssl dgst -sha256 -hmac "test" -binary | xxd -p -c 256)
curl "http://127.0.0.1:8080/aggregator/takehome/report/casino?from=2026-01-01T00:00:00.000Z&to=2026-01-31T23:59:59.999Z" \
  -H "Authorization: HMAC-SHA256 $SIGNATURE"
```

## Database Design Rationale And Scale Notes

Core model:

- `player_wallets`: hot state table with one row per `(user_id, currency)`.
- `game_rounds`: per round identity and finalization state.
- `action_ledger`: immutable action audit (bet/win/rollback) with action state transitions.
- `pending_rollbacks`: supports rollback-before-original semantics.

Why this design:

- Keeps mutable balance state narrow (`player_wallets`) for lock efficiency.
- Keeps complete auditable history in `action_ledger` for replay/reporting/debugging.
- Supports out-of-order rollback with deterministic eventual behavior.

Scale hardening practices:

- Targeted indexes for processing and reporting access patterns.
- Avoids full scans on online process path.
- Prepared path to partition `action_ledger` by date when row volume grows.
- Benchmark-driven tuning documented in [artifacts/benchmarks/phase8-benchmark-report.md](artifacts/benchmarks/phase8-benchmark-report.md).

## Seed Tooling

Seed users and balances:

```sh
npm run seed:users -- --users=5000 --currency=USD --initial-balance=1000000000 --user-prefix=seed-user
```

Optional args:

- `--batch-size` (default `1000`)
- `--start-index` (default `1`)
- `--summary-path` (default `artifacts/seed-summary.json`)

## RTP Game Runner

Run deterministic randomized rounds and validate RTP tolerance:

```sh
npm run runner:rtp -- --base-url=http://127.0.0.1:8080 --users=5000 --rounds=100000 --concurrency=50 --seed=20260519 --currency=USD --user-prefix=seed-user --tolerance=0.01
```

Default weighted payout model expectation is `0.95`:

- `0:0.2,0.5:0.2,1:0.25,1.5:0.2,2:0.15`

Useful optional args:

- `--bet-distribution` (default `50:0.35,100:0.35,200:0.2,500:0.1`)
- `--multiplier-distribution` (default `0:0.2,0.5:0.2,1:0.25,1.5:0.2,2:0.15`)
- `--summary-path` (default `artifacts/rtp-runner-summary.json`)
- `--per-user-csv` (optional CSV export)

## Test And Benchmark Runbook

Quality gates:

```sh
npm run lint:ci
npm test
npm run build
```

Phase 8 benchmark flow:

```sh
# API terminal
LOG_LEVEL=error PORT=8081 POSTGRES_PORT=5433 npm run start
```

```sh
# baseline
POSTGRES_PORT=5433 npm run benchmark:process -- --profile=phase8-report --label=phase8-baseline --base-url=http://127.0.0.1:8081

# tuned
POSTGRES_PORT=5433 npm run benchmark:process -- --profile=phase8-report --label=phase8-tuned --base-url=http://127.0.0.1:8081

# scale (1,000,000 rounds)
POSTGRES_PORT=5433 npm run benchmark:process -- --profile=phase8-scale --label=phase8-scale --base-url=http://127.0.0.1:8081 --skip-seed --connections=200
```

Artifacts:

- Benchmark JSON + diagnostics under `artifacts/benchmarks/`
- Report file at [artifacts/benchmarks/phase8-benchmark-report.md](artifacts/benchmarks/phase8-benchmark-report.md)

## Assumptions And Limitations

- Monetary values are integer minor units (`bigint` in persistence path).
- HMAC secret is shared and static; no key rotation endpoint is implemented.
- Idempotency infrastructure exists, but endpoints must opt-in via metadata/decorator.
- RTP reporting currently aggregates from ledger queries (no materialized daily aggregate table yet).
- `action_ledger` partitioning strategy is prepared but not yet applied.
