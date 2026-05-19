-- Phase 8 observability queries for process benchmark runs.
-- Run with:
-- docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f src/tools/benchmark-observability.sql

-- 1) Current lock pressure and wait age.
SELECT
  now() AS captured_at,
  COUNT(*) FILTER (WHERE wait_event_type = 'Lock') AS waiting_sessions,
  COALESCE(
    MAX(EXTRACT(EPOCH FROM now() - query_start) * 1000)
      FILTER (WHERE wait_event_type = 'Lock'),
    0
  ) AS max_lock_wait_ms
FROM pg_stat_activity
WHERE datname = current_database()
  AND pid <> pg_backend_pid();

-- 2) Long-running active queries (potential slow operations).
SELECT
  pid,
  state,
  wait_event_type,
  wait_event,
  ROUND((EXTRACT(EPOCH FROM now() - query_start) * 1000)::numeric, 2) AS query_age_ms,
  left(regexp_replace(query, '\s+', ' ', 'g'), 240) AS query_excerpt
FROM pg_stat_activity
WHERE datname = current_database()
  AND pid <> pg_backend_pid()
  AND state <> 'idle'
ORDER BY query_age_ms DESC
LIMIT 20;

-- 3) Table/index access patterns (seq scans indicate missing indexes).
SELECT
  relname AS table_name,
  seq_scan,
  idx_scan,
  n_live_tup,
  n_dead_tup
FROM pg_stat_user_tables
ORDER BY seq_scan DESC, n_dead_tup DESC
LIMIT 20;

-- 4) Table and index size footprint.
SELECT
  relname AS table_name,
  pg_size_pretty(pg_total_relation_size(relid)) AS total_size,
  pg_size_pretty(pg_relation_size(relid)) AS table_size,
  pg_size_pretty(pg_indexes_size(relid)) AS index_size,
  pg_total_relation_size(relid) AS total_bytes
FROM pg_catalog.pg_statio_user_tables
ORDER BY total_bytes DESC
LIMIT 20;

-- 5) DB-level cache efficiency and temp usage counters.
SELECT
  datname,
  xact_commit,
  xact_rollback,
  tup_inserted,
  tup_updated,
  tup_deleted,
  blks_read,
  blks_hit,
  temp_files,
  temp_bytes,
  CASE
    WHEN blks_read + blks_hit = 0 THEN 0
    ELSE ROUND((blks_hit::numeric / (blks_hit + blks_read)::numeric) * 100, 2)
  END AS buffer_hit_ratio_pct
FROM pg_stat_database
WHERE datname = current_database();
