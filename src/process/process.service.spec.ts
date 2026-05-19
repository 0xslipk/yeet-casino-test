import { HttpException } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import t from 'tap';
import { DataSource } from 'typeorm';
import {
  ProcessActionType,
  ProcessRequestDto,
} from './dto/process-request.dto';
import { ProcessService } from './process.service';
import {
  INSUFFICIENT_FUNDS_CODE,
  INSUFFICIENT_FUNDS_MESSAGE,
} from './process.types';
import {
  ActionLedgerEntity,
  ActionState,
  ActionType,
} from '../database/entities/action-ledger.entity';
import { GameRoundEntity } from '../database/entities/game-round.entity';
import { PendingRollbackEntity } from '../database/entities/pending-rollback.entity';
import { PlayerWalletEntity } from '../database/entities/player-wallet.entity';

const USER_ID = '8|USDT|USD';
const CURRENCY = 'USD';
const GAME = 'acceptance:test';
const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface FakeState {
  actions: Map<string, ActionLedgerEntity>;
  pendingRollbacks: Map<string, PendingRollbackEntity>;
  rounds: Map<string, GameRoundEntity>;
  wallets: Map<string, PlayerWalletEntity>;
}

function walletKey(userId: string, currency: string): string {
  return `${userId}:${currency}`;
}

function roundKey(gameId: string, userId: string, currency: string): string {
  return `${gameId}:${userId}:${currency}`;
}

function cloneState(state: FakeState): FakeState {
  return {
    actions: new Map(
      Array.from(state.actions.entries()).map(([key, value]) => [
        key,
        { ...value },
      ]),
    ),
    pendingRollbacks: new Map(
      Array.from(state.pendingRollbacks.entries()).map(([key, value]) => [
        key,
        { ...value },
      ]),
    ),
    rounds: new Map(
      Array.from(state.rounds.entries()).map(([key, value]) => [
        key,
        { ...value },
      ]),
    ),
    wallets: new Map(
      Array.from(state.wallets.entries()).map(([key, value]) => [
        key,
        { ...value },
      ]),
    ),
  };
}

class FakeEntityManager {
  public walletLockModes: string[] = [];

  constructor(private readonly state: FakeState) {}

  public async find(entity: unknown, options: any): Promise<any[]> {
    if (entity === ActionLedgerEntity) {
      let actions = Array.from(this.state.actions.values());

      if (options?.where?.actionId) {
        const actionIds = this.extractWhereValues(options.where.actionId);
        actions = actions.filter((action) =>
          actionIds.includes(action.actionId),
        );
      }

      if (options?.where?.originalActionId) {
        const originalActionIds = this.extractWhereValues(
          options.where.originalActionId,
        );
        actions = actions.filter((action) => {
          if (!action.originalActionId) {
            return false;
          }

          return originalActionIds.includes(action.originalActionId);
        });
      }

      if (options?.select?.actionId && options?.select?.txId) {
        return actions.map((action) => ({
          actionId: action.actionId,
          txId: action.txId,
        }));
      }

      return actions.map((action) => ({ ...action }));
    }

    if (entity === PendingRollbackEntity) {
      let pendingRollbacks = Array.from(this.state.pendingRollbacks.values());

      if (options?.where?.originalActionId) {
        const originalActionIds = this.extractWhereValues(
          options.where.originalActionId,
        );
        pendingRollbacks = pendingRollbacks.filter((rollback) =>
          originalActionIds.includes(rollback.originalActionId),
        );
      }

      return pendingRollbacks.map((rollback) => ({ ...rollback }));
    }

    return [];
  }

  public createQueryBuilder() {
    const context: {
      value: Record<string, unknown> | null;
    } = {
      value: null,
    };

    const builder = {
      execute: async () => {
        if (!context.value) {
          return;
        }

        const key = roundKey(
          context.value.gameId as string,
          context.value.userId as string,
          context.value.currency as string,
        );
        const existing = this.state.rounds.get(key);

        this.state.rounds.set(key, {
          createdAt: existing?.createdAt ?? new Date(),
          currency: context.value.currency as string,
          finished: (context.value.finished as boolean) ?? false,
          game: context.value.game as string,
          gameId: context.value.gameId as string,
          updatedAt: new Date(),
          userId: context.value.userId as string,
        });
      },
      insert: () => builder,
      into: () => builder,
      orUpdate: () => builder,
      values: (input: Record<string, unknown>) => {
        context.value = input;
        return builder;
      },
    };

    return builder;
  }

  public async findOne(entity: unknown, options: any): Promise<any> {
    if (entity === PlayerWalletEntity) {
      if (options?.lock?.mode) {
        this.walletLockModes.push(options.lock.mode);
      }

      const key = walletKey(options.where.userId, options.where.currency);
      const wallet = this.state.wallets.get(key);

      return wallet ? { ...wallet } : null;
    }

    if (entity === ActionLedgerEntity) {
      if (options.where.actionId) {
        const action = this.state.actions.get(options.where.actionId);
        return action ? { ...action } : null;
      }

      if (options.where.originalActionId) {
        const action = Array.from(this.state.actions.values()).find((value) => {
          if (value.originalActionId !== options.where.originalActionId) {
            return false;
          }

          if (!options.where.actionType) {
            return true;
          }

          return value.actionType === options.where.actionType;
        });

        return action ? { ...action } : null;
      }

      return null;
    }

    if (entity === PendingRollbackEntity) {
      const pending = this.state.pendingRollbacks.get(
        options.where.originalActionId,
      );

      return pending ? { ...pending } : null;
    }

    if (entity === GameRoundEntity) {
      const key = roundKey(
        options.where.gameId,
        options.where.userId,
        options.where.currency,
      );
      const round = this.state.rounds.get(key);

      return round ? { ...round } : null;
    }

    return null;
  }

  public async insert(
    entity: unknown,
    values: Record<string, unknown>,
  ): Promise<void> {
    if (entity === PlayerWalletEntity) {
      const key = walletKey(values.userId as string, values.currency as string);

      if (this.state.wallets.has(key)) {
        throw { code: '23505' };
      }

      this.state.wallets.set(key, {
        balanceMinor: (values.balanceMinor as string) ?? '0',
        createdAt: new Date(),
        currency: values.currency as string,
        updatedAt: new Date(),
        userId: values.userId as string,
      } as PlayerWalletEntity);
      return;
    }

    if (entity === ActionLedgerEntity) {
      const actionId = values.actionId as string;

      if (this.state.actions.has(actionId)) {
        throw { code: '23505' };
      }

      if (values.actionType === ActionType.Rollback) {
        const originalActionId = values.originalActionId as string | null;

        const hasRollbackForOriginal = Array.from(
          this.state.actions.values(),
        ).some(
          (action) =>
            action.actionType === ActionType.Rollback &&
            action.originalActionId === originalActionId,
        );

        if (hasRollbackForOriginal) {
          throw { code: '23505' };
        }
      }

      this.state.actions.set(actionId, {
        actionId,
        actionType: values.actionType as ActionType,
        amountMinor: (values.amountMinor as string | null) ?? null,
        currency: values.currency as string,
        game: values.game as string,
        gameId: values.gameId as string,
        originalActionId: (values.originalActionId as string | null) ?? null,
        processedAt: new Date(),
        rolledBackByActionId:
          (values.rolledBackByActionId as string | null) ?? null,
        state: values.state as ActionState,
        txId: values.txId as string,
        userId: values.userId as string,
      });
      return;
    }

    if (entity === PendingRollbackEntity) {
      const originalActionId = values.originalActionId as string;
      const rollbackActionId = values.rollbackActionId as string;

      if (this.state.pendingRollbacks.has(originalActionId)) {
        throw { code: '23505' };
      }

      const hasRollbackActionId = Array.from(
        this.state.pendingRollbacks.values(),
      ).some((pending) => pending.rollbackActionId === rollbackActionId);

      if (hasRollbackActionId) {
        throw { code: '23505' };
      }

      this.state.pendingRollbacks.set(originalActionId, {
        createdAt: new Date(),
        currency: values.currency as string,
        gameId: values.gameId as string,
        originalActionId,
        rollbackActionId,
        userId: values.userId as string,
      });
      return;
    }

    if (entity === GameRoundEntity) {
      const key = roundKey(
        values.gameId as string,
        values.userId as string,
        values.currency as string,
      );

      this.state.rounds.set(key, {
        createdAt: new Date(),
        currency: values.currency as string,
        finished: (values.finished as boolean) ?? false,
        game: values.game as string,
        gameId: values.gameId as string,
        updatedAt: new Date(),
        userId: values.userId as string,
      });
    }
  }

  public async save(
    entity: unknown,
    value: Record<string, unknown>,
  ): Promise<void> {
    if (entity === ActionLedgerEntity) {
      this.state.actions.set(value.actionId as string, {
        ...(value as unknown as ActionLedgerEntity),
      });
      return;
    }

    if (entity === PlayerWalletEntity) {
      const key = walletKey(value.userId as string, value.currency as string);
      this.state.wallets.set(key, {
        ...(value as unknown as PlayerWalletEntity),
        updatedAt: new Date(),
      });
      return;
    }

    if (entity === GameRoundEntity) {
      const key = roundKey(
        value.gameId as string,
        value.userId as string,
        value.currency as string,
      );
      this.state.rounds.set(key, {
        ...(value as unknown as GameRoundEntity),
        updatedAt: new Date(),
      });
    }
  }

  public async delete(
    entity: unknown,
    criteria: Record<string, unknown>,
  ): Promise<void> {
    if (entity === PendingRollbackEntity) {
      this.state.pendingRollbacks.delete(criteria.originalActionId as string);
    }
  }

  private extractWhereValues(input: unknown): string[] {
    if (Array.isArray(input)) {
      return input.map((value) => String(value));
    }

    if (!input || typeof input !== 'object') {
      return [String(input)];
    }

    const maybeFindOperator = input as {
      _value?: unknown;
      value?: unknown;
    };
    const values = maybeFindOperator._value ?? maybeFindOperator.value ?? input;

    if (Array.isArray(values)) {
      return values.map((value) => String(value));
    }

    return [String(values)];
  }
}

class FakeDataSource {
  public lastManager: FakeEntityManager | null = null;
  private state: FakeState;

  constructor(initialBalanceMinor = '0') {
    this.state = {
      actions: new Map(),
      pendingRollbacks: new Map(),
      rounds: new Map(),
      wallets: new Map([
        [
          walletKey(USER_ID, CURRENCY),
          {
            balanceMinor: initialBalanceMinor,
            createdAt: new Date(),
            currency: CURRENCY,
            updatedAt: new Date(),
            userId: USER_ID,
          } as PlayerWalletEntity,
        ],
      ]),
    };
  }

  public getRepository(entity: unknown): {
    findOne: (options: any) => Promise<any>;
  } {
    if (entity !== PlayerWalletEntity) {
      throw new Error('unsupported repository');
    }

    return {
      findOne: async (options: any) => {
        const key = walletKey(options.where.userId, options.where.currency);
        const wallet = this.state.wallets.get(key);

        return wallet ? { ...wallet } : null;
      },
    };
  }

  public async transaction<T>(
    callback: (manager: FakeEntityManager) => Promise<T>,
  ): Promise<T> {
    const transactionState = cloneState(this.state);
    const manager = new FakeEntityManager(transactionState);
    this.lastManager = manager;

    try {
      const result = await callback(manager);
      this.state = transactionState;
      return result;
    } catch (error) {
      throw error;
    }
  }

  public getBalanceMinor(userId: string, currency: string): bigint {
    const wallet = this.state.wallets.get(walletKey(userId, currency));

    return BigInt(wallet?.balanceMinor ?? '0');
  }

  public getActionCount(): number {
    return this.state.actions.size;
  }

  public getAction(actionId: string): ActionLedgerEntity | null {
    return this.state.actions.get(actionId) ?? null;
  }

  public getPendingRollback(
    originalActionId: string,
  ): PendingRollbackEntity | null {
    return this.state.pendingRollbacks.get(originalActionId) ?? null;
  }
}

function createProcessRequest(
  actions: ProcessRequestDto['actions'],
): ProcessRequestDto {
  return {
    actions,
    currency: CURRENCY,
    finished: false,
    game: GAME,
    game_id: '1761032910245540510',
    user_id: USER_ID,
  };
}

const NOOP_LOGGER = {
  error: () => undefined,
} as unknown as PinoLogger;

function createProcessService(dataSource: FakeDataSource): ProcessService {
  return new ProcessService(dataSource as unknown as DataSource, NOOP_LOGGER);
}

t.test('ProcessService', (t) => {
  t.test('Scenario B - balance lookup returns current balance', async (t) => {
    const dataSource = new FakeDataSource('74322001');
    const service = createProcessService(dataSource);

    const response = await service.process({
      currency: CURRENCY,
      game: GAME,
      user_id: USER_ID,
    });

    t.same(response, { balance: 74322001 });
  });

  t.test(
    'Scenario C - single bet reduces balance and emits transaction',
    async (t) => {
      const dataSource = new FakeDataSource('74322001');
      const service = createProcessService(dataSource);

      const response = await service.process(
        createProcessRequest([
          {
            action: ProcessActionType.Bet,
            action_id: '3b42f070-dab5-4d6c-8bc6-7241b68f00bd',
            amount: 100,
          },
        ]),
      );

      t.equal(response.balance, 74321901);
      t.equal((response as any).transactions.length, 1);
      t.match((response as any).transactions[0].tx_id, UUID_V4_REGEX);
      t.equal(dataSource.getBalanceMinor(USER_ID, CURRENCY), 74321901n);
      t.same(dataSource.lastManager?.walletLockModes, ['pessimistic_write']);
    },
  );

  t.test(
    'Scenario D - bet and win in same call preserve action order',
    async (t) => {
      const dataSource = new FakeDataSource('74322001');
      const service = createProcessService(dataSource);

      const response = await service.process(
        createProcessRequest([
          {
            action: ProcessActionType.Bet,
            action_id: '7c8affbf-53fd-4fcc-b1ca-18118c5dd287',
            amount: 100,
          },
          {
            action: ProcessActionType.Win,
            action_id: '86441c7a-560e-4501-b829-110af6a1b956',
            amount: 250,
          },
        ]),
      );

      t.equal(response.balance, 74322151);
      t.same(
        (response as any).transactions.map((tx: any) => tx.action_id),
        [
          '7c8affbf-53fd-4fcc-b1ca-18118c5dd287',
          '86441c7a-560e-4501-b829-110af6a1b956',
        ],
      );
      t.equal(dataSource.getBalanceMinor(USER_ID, CURRENCY), 74322151n);
    },
  );

  t.test(
    'Scenario E - insufficient funds returns domain error and rolls back',
    async (t) => {
      const dataSource = new FakeDataSource('100');
      const service = createProcessService(dataSource);

      try {
        await service.process(
          createProcessRequest([
            {
              action: ProcessActionType.Bet,
              action_id: '6c1e98e8-8e93-4856-b6ef-8b2ddc6c4cbc',
              amount: 200,
            },
          ]),
        );
        t.fail('Expected insufficient funds to throw an error');
      } catch (error) {
        t.type(error, HttpException);
        t.equal((error as HttpException).getStatus(), 422);
        t.same((error as HttpException).getResponse(), {
          code: INSUFFICIENT_FUNDS_CODE,
          message: INSUFFICIENT_FUNDS_MESSAGE,
        });
      }

      t.equal(dataSource.getBalanceMinor(USER_ID, CURRENCY), 100n);
      t.equal(dataSource.getActionCount(), 0);
    },
  );

  t.test('Scenario F - bet then win on separate calls', async (t) => {
    const dataSource = new FakeDataSource('74322001');
    const service = createProcessService(dataSource);

    const first = await service.process(
      createProcessRequest([
        {
          action: ProcessActionType.Bet,
          action_id: '19bd35d5-50c3-4720-a402-145a46ab874c',
          amount: 100,
        },
      ]),
    );

    const second = await service.process(
      createProcessRequest([
        {
          action: ProcessActionType.Win,
          action_id: 'dcafc246-24b6-458b-a823-f6e7ecd6e9c3',
          amount: 700,
        },
      ]),
    );

    t.equal(first.balance, 74321901);
    t.equal(second.balance, 74322601);
    t.equal(dataSource.getBalanceMinor(USER_ID, CURRENCY), 74322601n);
  });

  t.test(
    'replayed actions return original tx_id without re-applying balance',
    async (t) => {
      const dataSource = new FakeDataSource('1000');
      const service = createProcessService(dataSource);

      const first = await service.process(
        createProcessRequest([
          {
            action: ProcessActionType.Bet,
            action_id: 'f61c5eba-fb26-4070-89b5-c3a2edf54c02',
            amount: 100,
          },
        ]),
      );

      const replay = await service.process(
        createProcessRequest([
          {
            action: ProcessActionType.Bet,
            action_id: 'f61c5eba-fb26-4070-89b5-c3a2edf54c02',
            amount: 100,
          },
          {
            action: ProcessActionType.Bet,
            action_id: 'd94b2fa5-e87f-4d8e-9a01-4a443ed5c11c',
            amount: 50,
          },
        ]),
      );

      t.equal(
        (first as any).transactions[0].tx_id,
        (replay as any).transactions[0].tx_id,
      );
      t.equal(dataSource.getBalanceMinor(USER_ID, CURRENCY), 850n);
    },
  );

  t.test('Scenario G - bet then rollback that bet', async (t) => {
    const dataSource = new FakeDataSource('74322001');
    const service = createProcessService(dataSource);

    const betResponse = await service.process(
      createProcessRequest([
        {
          action: ProcessActionType.Bet,
          action_id: '4dbcbf1d-bcf6-43e9-9a62-7d3c0f3c6486',
          amount: 100,
        },
      ]),
    );

    const rollbackResponse = await service.process(
      createProcessRequest([
        {
          action: ProcessActionType.Rollback,
          action_id: 'c9a9c3a7-e9e8-4f5a-9fdf-1d8a377d1b8f',
          original_action_id: '4dbcbf1d-bcf6-43e9-9a62-7d3c0f3c6486',
        },
      ]),
    );

    const originalAction = dataSource.getAction(
      '4dbcbf1d-bcf6-43e9-9a62-7d3c0f3c6486',
    );
    const rollbackAction = dataSource.getAction(
      'c9a9c3a7-e9e8-4f5a-9fdf-1d8a377d1b8f',
    );

    t.equal(betResponse.balance, 74321901);
    t.equal(rollbackResponse.balance, 74322001);
    t.equal(dataSource.getBalanceMinor(USER_ID, CURRENCY), 74322001n);
    t.equal(originalAction?.state, ActionState.Reversed);
    t.equal(
      originalAction?.rolledBackByActionId,
      'c9a9c3a7-e9e8-4f5a-9fdf-1d8a377d1b8f',
    );
    t.equal(rollbackAction?.actionType, ActionType.Rollback);
    t.equal(
      rollbackAction?.originalActionId,
      '4dbcbf1d-bcf6-43e9-9a62-7d3c0f3c6486',
    );
  });

  t.test('Scenario I - rollback arrives before bet', async (t) => {
    const dataSource = new FakeDataSource('1000');
    const service = createProcessService(dataSource);

    const rollbackFirst = await service.process(
      createProcessRequest([
        {
          action: ProcessActionType.Rollback,
          action_id: '65d57850-5ee3-418b-b1b0-b4975242efcf',
          original_action_id: '27710aca-60f9-4259-a9bb-26f75cd05917',
        },
      ]),
    );

    const laterBet = await service.process(
      createProcessRequest([
        {
          action: ProcessActionType.Bet,
          action_id: '27710aca-60f9-4259-a9bb-26f75cd05917',
          amount: 100,
        },
      ]),
    );

    const originalAction = dataSource.getAction(
      '27710aca-60f9-4259-a9bb-26f75cd05917',
    );

    t.equal(rollbackFirst.balance, 1000);
    t.equal(laterBet.balance, 1000);
    t.equal(dataSource.getBalanceMinor(USER_ID, CURRENCY), 1000n);
    t.equal(originalAction?.state, ActionState.NoopPreRolledBack);
    t.equal(
      originalAction?.rolledBackByActionId,
      '65d57850-5ee3-418b-b1b0-b4975242efcf',
    );
    t.equal(
      dataSource.getPendingRollback('27710aca-60f9-4259-a9bb-26f75cd05917'),
      null,
    );
  });

  t.test(
    'Scenario J - rollbacks before bet and win produce no net effect',
    async (t) => {
      const dataSource = new FakeDataSource('1000');
      const service = createProcessService(dataSource);

      const rollbackFirst = await service.process(
        createProcessRequest([
          {
            action: ProcessActionType.Rollback,
            action_id: '12af93e7-f208-46f1-9399-4c1668fdd675',
            original_action_id: 'a2fd2ce9-5184-48b6-bdde-f6ba05d32e01',
          },
          {
            action: ProcessActionType.Rollback,
            action_id: '85762689-2ab3-40d6-a7cd-e3babb53ae06',
            original_action_id: '7e4ad25b-b2c2-4eb7-b38e-63e7ddcdab52',
          },
        ]),
      );

      const laterOriginals = await service.process(
        createProcessRequest([
          {
            action: ProcessActionType.Bet,
            action_id: 'a2fd2ce9-5184-48b6-bdde-f6ba05d32e01',
            amount: 100,
          },
          {
            action: ProcessActionType.Win,
            action_id: '7e4ad25b-b2c2-4eb7-b38e-63e7ddcdab52',
            amount: 200,
          },
        ]),
      );

      const betAction = dataSource.getAction(
        'a2fd2ce9-5184-48b6-bdde-f6ba05d32e01',
      );
      const winAction = dataSource.getAction(
        '7e4ad25b-b2c2-4eb7-b38e-63e7ddcdab52',
      );

      t.equal(rollbackFirst.balance, 1000);
      t.equal(laterOriginals.balance, 1000);
      t.equal(dataSource.getBalanceMinor(USER_ID, CURRENCY), 1000n);
      t.equal(betAction?.state, ActionState.NoopPreRolledBack);
      t.equal(winAction?.state, ActionState.NoopPreRolledBack);
      t.equal(
        betAction?.rolledBackByActionId,
        '12af93e7-f208-46f1-9399-4c1668fdd675',
      );
      t.equal(
        winAction?.rolledBackByActionId,
        '85762689-2ab3-40d6-a7cd-e3babb53ae06',
      );
    },
  );

  t.test('duplicate rollback action does not double reverse', async (t) => {
    const dataSource = new FakeDataSource('1000');
    const service = createProcessService(dataSource);

    await service.process(
      createProcessRequest([
        {
          action: ProcessActionType.Bet,
          action_id: '11111111-1111-4111-8111-111111111111',
          amount: 100,
        },
      ]),
    );

    const firstRollback = await service.process(
      createProcessRequest([
        {
          action: ProcessActionType.Rollback,
          action_id: '22222222-2222-4222-8222-222222222222',
          original_action_id: '11111111-1111-4111-8111-111111111111',
        },
      ]),
    );

    const replayRollback = await service.process(
      createProcessRequest([
        {
          action: ProcessActionType.Rollback,
          action_id: '22222222-2222-4222-8222-222222222222',
          original_action_id: '11111111-1111-4111-8111-111111111111',
        },
      ]),
    );

    const originalAction = dataSource.getAction(
      '11111111-1111-4111-8111-111111111111',
    );

    t.equal(firstRollback.balance, 1000);
    t.equal(replayRollback.balance, 1000);
    t.equal(dataSource.getBalanceMinor(USER_ID, CURRENCY), 1000n);
    t.equal(
      (firstRollback as any).transactions[0].tx_id,
      (replayRollback as any).transactions[0].tx_id,
    );
    t.equal(originalAction?.state, ActionState.Reversed);
    t.equal(dataSource.getBalanceMinor(USER_ID, CURRENCY), 1000n);
    t.equal(dataSource.getActionCount(), 2);
  });

  t.end();
});
