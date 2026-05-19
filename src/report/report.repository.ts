import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  CasinoReportQueryInput,
  PerUserReportQueryInput,
  RawReportRow,
} from './report.types';

@Injectable()
export class ReportRepository {
  constructor(private readonly dataSource: DataSource) {}

  public async countPerUserRows(
    input: Omit<PerUserReportQueryInput, 'limit' | 'offset'>,
  ): Promise<number> {
    const rows = await this.dataSource.query<{ total_items: string }[]>(
      `
        SELECT COUNT(*)::text AS total_items
        FROM (
          SELECT al.user_id, al.currency
          FROM action_ledger al
          WHERE al.processed_at >= $1
            AND al.processed_at <= $2
            AND ($3::text IS NULL OR al.currency = $3::text)
          GROUP BY al.user_id, al.currency
        ) grouped
      `,
      [input.from.toISOString(), input.to.toISOString(), input.currency],
    );

    return Number(rows[0]?.total_items ?? '0');
  }

  public async fetchCasinoRow(
    input: CasinoReportQueryInput,
  ): Promise<RawReportRow | null> {
    const rows = await this.dataSource.query<RawReportRow[]>(
      `
        SELECT
          $3::text AS currency,
          COUNT(DISTINCT CASE
            WHEN al.action_type IN ('bet', 'win')
              AND al.state = 'applied'
            THEN al.game_id
          END)::text AS rounds,
          COALESCE(
            SUM(CASE
              WHEN al.action_type = 'bet'
                AND al.state = 'applied'
              THEN al.amount_minor::bigint
              ELSE 0
            END),
            0
          )::text AS total_bet,
          COALESCE(
            SUM(CASE
              WHEN al.action_type = 'win'
                AND al.state = 'applied'
              THEN al.amount_minor::bigint
              ELSE 0
            END),
            0
          )::text AS total_win,
          COALESCE(
            SUM(CASE
              WHEN al.action_type = 'bet'
                AND al.state IN ('reversed', 'noop_prerolled_back')
              THEN al.amount_minor::bigint
              ELSE 0
            END),
            0
          )::text AS rolled_back_bet,
          COALESCE(
            SUM(CASE
              WHEN al.action_type = 'win'
                AND al.state IN ('reversed', 'noop_prerolled_back')
              THEN al.amount_minor::bigint
              ELSE 0
            END),
            0
          )::text AS rolled_back_win
        FROM action_ledger al
        WHERE al.processed_at >= $1
          AND al.processed_at <= $2
          AND ($3::text IS NULL OR al.currency = $3::text)
      `,
      [input.from.toISOString(), input.to.toISOString(), input.currency],
    );

    return rows[0] ?? null;
  }

  public async fetchPerUserRows(
    input: PerUserReportQueryInput,
  ): Promise<RawReportRow[]> {
    return this.dataSource.query<RawReportRow[]>(
      `
        SELECT
          al.user_id,
          al.currency,
          COUNT(DISTINCT CASE
            WHEN al.action_type IN ('bet', 'win')
              AND al.state = 'applied'
            THEN al.game_id
          END)::text AS rounds,
          COALESCE(
            SUM(CASE
              WHEN al.action_type = 'bet'
                AND al.state = 'applied'
              THEN al.amount_minor::bigint
              ELSE 0
            END),
            0
          )::text AS total_bet,
          COALESCE(
            SUM(CASE
              WHEN al.action_type = 'win'
                AND al.state = 'applied'
              THEN al.amount_minor::bigint
              ELSE 0
            END),
            0
          )::text AS total_win,
          COALESCE(
            SUM(CASE
              WHEN al.action_type = 'bet'
                AND al.state IN ('reversed', 'noop_prerolled_back')
              THEN al.amount_minor::bigint
              ELSE 0
            END),
            0
          )::text AS rolled_back_bet,
          COALESCE(
            SUM(CASE
              WHEN al.action_type = 'win'
                AND al.state IN ('reversed', 'noop_prerolled_back')
              THEN al.amount_minor::bigint
              ELSE 0
            END),
            0
          )::text AS rolled_back_win
        FROM action_ledger al
        WHERE al.processed_at >= $1
          AND al.processed_at <= $2
          AND ($3::text IS NULL OR al.currency = $3::text)
        GROUP BY al.user_id, al.currency
        ORDER BY al.user_id ASC, al.currency ASC
        LIMIT $4 OFFSET $5
      `,
      [
        input.from.toISOString(),
        input.to.toISOString(),
        input.currency,
        input.limit,
        input.offset,
      ],
    );
  }
}
