import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { RtpReportQueryDto } from './dto/rtp-report-query.dto';
import { ReportRepository } from './report.repository';
import {
  RtpCasinoReportResponse,
  RawReportRow,
  RtpUserRow,
  RtpUsersReportResponse,
} from './report.types';

@Injectable()
export class ReportService {
  constructor(
    private readonly reportRepository: ReportRepository,
    @InjectPinoLogger(ReportService.name)
    private readonly logger: PinoLogger,
  ) {}

  public async getCasinoReport(
    query: RtpReportQueryDto,
  ): Promise<RtpCasinoReportResponse> {
    try {
      const { currency, from, to } = this.parseTimeWindow(query);

      const row = await this.reportRepository.fetchCasinoRow({
        currency,
        from,
        to,
      });

      const mapped = this.mapRawRow(row);

      return {
        currency,
        from: query.from,
        rolled_back_bet: mapped.rolled_back_bet,
        rolled_back_win: mapped.rolled_back_win,
        rounds: mapped.rounds,
        rtp: mapped.rtp,
        to: query.to,
        total_bet: mapped.total_bet,
        total_win: mapped.total_win,
      };
    } catch (err) {
      this.logger.error(
        {
          err,
          currency: query.currency ?? null,
          from: query.from,
          to: query.to,
        },
        'Error generating casino report',
      );
      throw err;
    }
  }

  public async getUsersReport(
    query: RtpReportQueryDto,
  ): Promise<RtpUsersReportResponse> {
    try {
      const { currency, from, to } = this.parseTimeWindow(query);
      const page = query.page ?? 1;
      const pageSize = query.page_size ?? 100;
      const offset = (page - 1) * pageSize;

      const [totalItems, rows] = await Promise.all([
        this.reportRepository.countPerUserRows({
          currency,
          from,
          to,
        }),
        this.reportRepository.fetchPerUserRows({
          currency,
          from,
          limit: pageSize,
          offset,
          to,
        }),
      ]);

      const items = rows.map((row) => {
        const mapped = this.mapRawRow(row);

        return {
          currency: row.currency ?? '',
          rolled_back_bet: mapped.rolled_back_bet,
          rolled_back_win: mapped.rolled_back_win,
          rounds: mapped.rounds,
          rtp: mapped.rtp,
          total_bet: mapped.total_bet,
          total_win: mapped.total_win,
          user_id: row.user_id ?? '',
        } as RtpUserRow;
      });

      return {
        from: query.from,
        items,
        page,
        page_size: pageSize,
        to: query.to,
        total_items: totalItems,
      };
    } catch (err) {
      this.logger.error(
        {
          err,
          currency: query.currency ?? null,
          from: query.from,
          to: query.to,
          page: query.page ?? 1,
          pageSize: query.page_size ?? 100,
        },
        'Error generating users report',
      );
      throw err;
    }
  }

  private mapRawRow(
    row: RawReportRow | null,
  ): Omit<RtpUserRow, 'currency' | 'user_id'> {
    const rounds = Number(row?.rounds ?? '0');
    const totalBet = Number(row?.total_bet ?? '0');
    const totalWin = Number(row?.total_win ?? '0');

    return {
      rolled_back_bet: Number(row?.rolled_back_bet ?? '0'),
      rolled_back_win: Number(row?.rolled_back_win ?? '0'),
      rounds,
      rtp: totalBet === 0 ? null : Number((totalWin / totalBet).toFixed(4)),
      total_bet: totalBet,
      total_win: totalWin,
    };
  }

  private parseTimeWindow(query: RtpReportQueryDto): {
    currency: string | null;
    from: Date;
    to: Date;
  } {
    const from = new Date(query.from);
    const to = new Date(query.to);

    if (from.getTime() > to.getTime()) {
      throw new BadRequestException('from must be less than or equal to to');
    }

    return {
      currency: query.currency ?? null,
      from,
      to,
    };
  }
}
