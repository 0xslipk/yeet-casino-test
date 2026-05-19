import { BadRequestException } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import t from 'tap';
import { RtpReportQueryDto } from './dto/rtp-report-query.dto';
import { ReportRepository } from './report.repository';
import { ReportService } from './report.service';
import { RawReportRow } from './report.types';

class FakeReportRepository {
  public countInput: Record<string, unknown> | null = null;
  public fetchCasinoInput: Record<string, unknown> | null = null;
  public fetchUsersInput: Record<string, unknown> | null = null;

  constructor(
    private readonly usersRows: RawReportRow[],
    private readonly casinoRow: RawReportRow | null,
  ) {}

  public async countPerUserRows(
    input: Record<string, unknown>,
  ): Promise<number> {
    this.countInput = input;
    return this.usersRows.length;
  }

  public async fetchCasinoRow(
    input: Record<string, unknown>,
  ): Promise<RawReportRow | null> {
    this.fetchCasinoInput = input;
    return this.casinoRow;
  }

  public async fetchPerUserRows(
    input: Record<string, unknown>,
  ): Promise<RawReportRow[]> {
    this.fetchUsersInput = input;

    const limit = Number(input.limit);
    const offset = Number(input.offset);

    return this.usersRows.slice(offset, offset + limit);
  }
}

function createQuery(
  overrides: Partial<RtpReportQueryDto> = {},
): RtpReportQueryDto {
  return {
    from: '2026-05-01T00:00:00.000Z',
    page: 1,
    page_size: 2,
    to: '2026-05-31T23:59:59.999Z',
    ...overrides,
  };
}

const NOOP_LOGGER = {
  error: () => undefined,
} as unknown as PinoLogger;

function createReportService(
  repository: FakeReportRepository,
): ReportService {
  return new ReportService(
    repository as unknown as ReportRepository,
    NOOP_LOGGER,
  );
}

t.test('ReportService', (t) => {
  t.test(
    'maps mixed totals with rollback amounts for user and casino reports',
    async (t) => {
      const rows: RawReportRow[] = [
        {
          currency: 'USD',
          rolled_back_bet: '100',
          rolled_back_win: '40',
          rounds: '12',
          total_bet: '1000',
          total_win: '950',
          user_id: 'user-1',
        },
        {
          currency: 'USD',
          rolled_back_bet: '0',
          rolled_back_win: '0',
          rounds: '7',
          total_bet: '500',
          total_win: '700',
          user_id: 'user-2',
        },
      ];

      const casinoRow: RawReportRow = {
        currency: 'USD',
        rolled_back_bet: '100',
        rolled_back_win: '40',
        rounds: '19',
        total_bet: '1500',
        total_win: '1650',
      };

      const repository = new FakeReportRepository(rows, casinoRow);
      const service = createReportService(repository);

      const users = await service.getUsersReport(
        createQuery({ currency: 'USD' }),
      );
      const casino = await service.getCasinoReport(
        createQuery({ currency: 'USD' }),
      );

      t.equal(users.items.length, 2);
      t.same(users.items[0], {
        currency: 'USD',
        rolled_back_bet: 100,
        rolled_back_win: 40,
        rounds: 12,
        rtp: 0.95,
        total_bet: 1000,
        total_win: 950,
        user_id: 'user-1',
      });
      t.same(users.items[1], {
        currency: 'USD',
        rolled_back_bet: 0,
        rolled_back_win: 0,
        rounds: 7,
        rtp: 1.4,
        total_bet: 500,
        total_win: 700,
        user_id: 'user-2',
      });
      t.same(casino, {
        currency: 'USD',
        from: '2026-05-01T00:00:00.000Z',
        rolled_back_bet: 100,
        rolled_back_win: 40,
        rounds: 19,
        rtp: 1.1,
        to: '2026-05-31T23:59:59.999Z',
        total_bet: 1500,
        total_win: 1650,
      });
    },
  );

  t.test('returns null rtp when denominator is zero', async (t) => {
    const rows: RawReportRow[] = [
      {
        currency: 'USD',
        rolled_back_bet: '50',
        rolled_back_win: '10',
        rounds: '0',
        total_bet: '0',
        total_win: '0',
        user_id: 'user-zero',
      },
    ];

    const repository = new FakeReportRepository(rows, rows[0]);
    const service = createReportService(repository);
    const users = await service.getUsersReport(createQuery());
    const casino = await service.getCasinoReport(createQuery());

    t.equal(users.items[0].rtp, null);
    t.equal(casino.rtp, null);
  });

  t.test('uses deterministic paging inputs', async (t) => {
    const rows: RawReportRow[] = [
      {
        currency: 'USD',
        rolled_back_bet: '0',
        rolled_back_win: '0',
        rounds: '1',
        total_bet: '100',
        total_win: '90',
        user_id: 'user-a',
      },
      {
        currency: 'USD',
        rolled_back_bet: '0',
        rolled_back_win: '0',
        rounds: '1',
        total_bet: '100',
        total_win: '95',
        user_id: 'user-b',
      },
      {
        currency: 'USD',
        rolled_back_bet: '0',
        rolled_back_win: '0',
        rounds: '1',
        total_bet: '100',
        total_win: '100',
        user_id: 'user-c',
      },
    ];

    const repository = new FakeReportRepository(rows, null);
    const service = createReportService(repository);

    const report = await service.getUsersReport(
      createQuery({
        page: 2,
        page_size: 1,
      }),
    );

    t.equal(report.items.length, 1);
    t.equal(report.items[0].user_id, 'user-b');
    t.same(repository.fetchUsersInput, {
      currency: null,
      from: new Date('2026-05-01T00:00:00.000Z'),
      limit: 1,
      offset: 1,
      to: new Date('2026-05-31T23:59:59.999Z'),
    });
  });

  t.test(
    'casino totals match summed per-user totals for same window',
    async (t) => {
      const rows: RawReportRow[] = [
        {
          currency: 'USD',
          rolled_back_bet: '100',
          rolled_back_win: '25',
          rounds: '11',
          total_bet: '1000',
          total_win: '900',
          user_id: 'user-1',
        },
        {
          currency: 'USD',
          rolled_back_bet: '20',
          rolled_back_win: '15',
          rounds: '5',
          total_bet: '500',
          total_win: '450',
          user_id: 'user-2',
        },
      ];

      const repository = new FakeReportRepository(rows, {
        currency: 'USD',
        rolled_back_bet: '120',
        rolled_back_win: '40',
        rounds: '16',
        total_bet: '1500',
        total_win: '1350',
      });
      const service = createReportService(repository);

      const users = await service.getUsersReport(
        createQuery({ currency: 'USD' }),
      );
      const casino = await service.getCasinoReport(
        createQuery({ currency: 'USD' }),
      );

      const sum = users.items.reduce(
        (acc, row) => {
          acc.rounds += row.rounds;
          acc.rolledBackBet += row.rolled_back_bet;
          acc.rolledBackWin += row.rolled_back_win;
          acc.totalBet += row.total_bet;
          acc.totalWin += row.total_win;
          return acc;
        },
        {
          rolledBackBet: 0,
          rolledBackWin: 0,
          rounds: 0,
          totalBet: 0,
          totalWin: 0,
        },
      );

      t.equal(casino.rounds, sum.rounds);
      t.equal(casino.total_bet, sum.totalBet);
      t.equal(casino.total_win, sum.totalWin);
      t.equal(casino.rolled_back_bet, sum.rolledBackBet);
      t.equal(casino.rolled_back_win, sum.rolledBackWin);
    },
  );

  t.test('rejects invalid time windows where from > to', async (t) => {
    const repository = new FakeReportRepository([], null);
    const service = createReportService(repository);

    try {
      await service.getUsersReport(
        createQuery({
          from: '2026-06-01T00:00:00.000Z',
          to: '2026-05-01T00:00:00.000Z',
        }),
      );
      t.fail('Expected invalid time window to fail');
    } catch (error) {
      t.type(error, BadRequestException);
      t.equal((error as BadRequestException).getStatus(), 400);
    }
  });

  t.end();
});
