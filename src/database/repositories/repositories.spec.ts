import t from 'tap';
import { Repository } from 'typeorm';
import { ActionLedgerRepository } from './action-ledger.repository';
import { GameRoundRepository } from './game-round.repository';
import { PendingRollbackRepository } from './pending-rollback.repository';
import { PlayerWalletRepository } from './player-wallet.repository';
import { ActionType } from '../entities/action-ledger.entity';

t.test('Database repositories', (t) => {
  t.test('PlayerWalletRepository delegates operations', async (t) => {
    const findOneCalls: Array<Record<string, unknown>> = [];
    const saveCalls: Array<Record<string, unknown>> = [];

    const repository = {
      create: (value: Record<string, unknown>) => value,
      findOne: async (input: Record<string, unknown>) => {
        findOneCalls.push(input);
        return null;
      },
      save: async (value: Record<string, unknown>) => {
        saveCalls.push(value);
        return value;
      },
    } as unknown as Repository<any>;

    const walletRepository = new PlayerWalletRepository(repository);

    const created = walletRepository.create({
      balanceMinor: '1000',
      currency: 'USD',
      userId: 'user-1',
    });

    t.equal(created.userId, 'user-1');

    await walletRepository.findByUserCurrency('user-1', 'USD');
    await walletRepository.save(created);

    t.same(findOneCalls[0], {
      where: {
        currency: 'USD',
        userId: 'user-1',
      },
    });
    t.equal(saveCalls.length, 1);
  });

  t.test('GameRoundRepository delegates operations', async (t) => {
    const findOneCalls: Array<Record<string, unknown>> = [];
    const saveCalls: Array<Record<string, unknown>> = [];

    const repository = {
      create: (value: Record<string, unknown>) => value,
      findOne: async (input: Record<string, unknown>) => {
        findOneCalls.push(input);
        return null;
      },
      save: async (value: Record<string, unknown>) => {
        saveCalls.push(value);
        return value;
      },
    } as unknown as Repository<any>;

    const gameRoundRepository = new GameRoundRepository(repository);
    const created = gameRoundRepository.create({
      currency: 'USD',
      finished: false,
      game: 'provider:game',
      gameId: 'game-1',
      userId: 'user-1',
    });

    t.equal(created.gameId, 'game-1');

    await gameRoundRepository.findByCompositeId('game-1', 'user-1', 'USD');
    await gameRoundRepository.save(created);

    t.same(findOneCalls[0], {
      where: {
        currency: 'USD',
        gameId: 'game-1',
        userId: 'user-1',
      },
    });
    t.equal(saveCalls.length, 1);
  });

  t.test('ActionLedgerRepository delegates operations', async (t) => {
    const findOneCalls: Array<Record<string, unknown>> = [];
    const saveCalls: Array<Record<string, unknown>> = [];

    const repository = {
      create: (value: Record<string, unknown>) => value,
      findOne: async (input: Record<string, unknown>) => {
        findOneCalls.push(input);
        return null;
      },
      save: async (value: Record<string, unknown>) => {
        saveCalls.push(value);
        return value;
      },
    } as unknown as Repository<any>;

    const actionLedgerRepository = new ActionLedgerRepository(repository);
    const created = actionLedgerRepository.create({
      actionId: 'd5a2f7be-4cc5-43b4-8ec8-849dccce3271',
      actionType: ActionType.Bet,
      amountMinor: '100',
      currency: 'USD',
      game: 'provider:game',
      gameId: 'game-1',
      txId: 'e61d8f0c-a8ef-4861-a4d3-b8d5d06f3648',
      userId: 'user-1',
    });

    t.equal(created.gameId, 'game-1');

    await actionLedgerRepository.findByActionId(
      'd5a2f7be-4cc5-43b4-8ec8-849dccce3271',
    );
    await actionLedgerRepository.save(created);

    t.same(findOneCalls[0], {
      where: {
        actionId: 'd5a2f7be-4cc5-43b4-8ec8-849dccce3271',
      },
    });
    t.equal(saveCalls.length, 1);
  });

  t.test('PendingRollbackRepository delegates operations', async (t) => {
    const deleteCalls: Array<Record<string, unknown>> = [];
    const findOneCalls: Array<Record<string, unknown>> = [];
    const saveCalls: Array<Record<string, unknown>> = [];

    const repository = {
      create: (value: Record<string, unknown>) => value,
      delete: async (input: Record<string, unknown>) => {
        deleteCalls.push(input);
        return { affected: 1, raw: [] };
      },
      findOne: async (input: Record<string, unknown>) => {
        findOneCalls.push(input);
        return null;
      },
      save: async (value: Record<string, unknown>) => {
        saveCalls.push(value);
        return value;
      },
    } as unknown as Repository<any>;

    const pendingRollbackRepository = new PendingRollbackRepository(repository);
    const created = pendingRollbackRepository.create({
      currency: 'USD',
      gameId: 'game-1',
      originalActionId: '2d0f8c96-b7eb-4451-9961-fca4d85a8d2f',
      rollbackActionId: '67308265-a4af-45b5-8ab5-e00358dca00f',
      userId: 'user-1',
    });

    t.equal(created.gameId, 'game-1');

    await pendingRollbackRepository.findByOriginalActionId(
      '2d0f8c96-b7eb-4451-9961-fca4d85a8d2f',
    );
    await pendingRollbackRepository.save(created);
    await pendingRollbackRepository.deleteByOriginalActionId(
      '2d0f8c96-b7eb-4451-9961-fca4d85a8d2f',
    );

    t.same(findOneCalls[0], {
      where: {
        originalActionId: '2d0f8c96-b7eb-4451-9961-fca4d85a8d2f',
      },
    });
    t.equal(saveCalls.length, 1);
    t.same(deleteCalls[0], {
      originalActionId: '2d0f8c96-b7eb-4451-9961-fca4d85a8d2f',
    });
  });

  t.end();
});
