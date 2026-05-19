import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { DataSource, EntityManager, In } from 'typeorm';
import {
  ProcessActionDto,
  ProcessActionType,
  ProcessRequestDto,
} from './dto/process-request.dto';
import { InsufficientFundsException } from './process.errors';
import { ProcessResponse, ProcessTransaction } from './process.types';
import {
  ActionLedgerEntity,
  ActionState,
  ActionType,
} from '../database/entities/action-ledger.entity';
import { GameRoundEntity } from '../database/entities/game-round.entity';
import { PendingRollbackEntity } from '../database/entities/pending-rollback.entity';
import { PlayerWalletEntity } from '../database/entities/player-wallet.entity';

@Injectable()
export class ProcessService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectPinoLogger(ProcessService.name)
    private readonly logger: PinoLogger,
  ) {}

  public async process(request: ProcessRequestDto): Promise<ProcessResponse> {
    const actions = request.actions ?? [];

    try {
      if (actions.length === 0) {
        return this.processBalanceOnly(request.user_id, request.currency);
      }

      if (!request.game_id) {
        throw new BadRequestException(
          'game_id is required when actions are provided',
        );
      }

      return this.dataSource.transaction((manager) =>
        this.processActions(manager, request, actions),
      );
    } catch (err) {
      this.logger.error(
        {
          err,
          userId: request.user_id,
          gameId: request.game_id ?? null,
          currency: request.currency,
          actionsCount: actions.length,
        },
        'Error processing request',
      );
      throw err;
    }
  }

  private async processBalanceOnly(
    userId: string,
    currency: string,
  ): Promise<ProcessResponse> {
    const wallet = await this.dataSource
      .getRepository(PlayerWalletEntity)
      .findOne({ where: { userId, currency } });

    return {
      balance: this.toApiBalance(BigInt(wallet?.balanceMinor ?? '0')),
    };
  }

  private async processActions(
    manager: EntityManager,
    request: ProcessRequestDto,
    actions: ProcessActionDto[],
  ): Promise<ProcessResponse> {
    const wallet = await this.lockOrCreateWallet(
      manager,
      request.user_id,
      request.currency,
    );
    let balance = BigInt(wallet.balanceMinor);
    const transactions: ProcessTransaction[] = [];
    const existingActionTxById = await this.loadExistingActionTxById(
      manager,
      actions,
    );
    const pendingRollbacksByOriginalActionId =
      await this.loadPendingRollbacksByOriginalActionId(manager, actions);

    for (const action of actions) {
      const existingTxId = existingActionTxById.get(action.action_id);

      if (existingTxId) {
        transactions.push({
          action_id: action.action_id,
          tx_id: existingTxId,
        });
        continue;
      }

      if (action.action === ProcessActionType.Rollback) {
        const rollback = await this.processRollbackAction(
          manager,
          request,
          action,
          balance,
        );
        balance = rollback.balance;
        transactions.push({
          action_id: action.action_id,
          tx_id: rollback.txId,
        });
        existingActionTxById.set(action.action_id, rollback.txId);
        continue;
      }

      const pendingRollback =
        pendingRollbacksByOriginalActionId.get(action.action_id) ?? null;

      const forward = await this.processForwardAction(
        manager,
        request,
        action,
        balance,
        pendingRollback,
      );
      balance = forward.balance;
      transactions.push({
        action_id: action.action_id,
        tx_id: forward.txId,
      });
      existingActionTxById.set(action.action_id, forward.txId);
    }

    wallet.balanceMinor = balance.toString();
    await manager.save(PlayerWalletEntity, wallet);
    await this.upsertRound(manager, request);

    return {
      game_id: request.game_id,
      transactions,
      balance: this.toApiBalance(balance),
    };
  }

  private async processForwardAction(
    manager: EntityManager,
    request: ProcessRequestDto,
    action: ProcessActionDto,
    balance: bigint,
    pendingRollback: PendingRollbackEntity | null,
  ): Promise<{ balance: bigint; txId: string }> {
    let nextBalance = balance;
    let state = ActionState.Applied;
    let rolledBackByActionId: string | null = null;
    const amount = BigInt(action.amount ?? 0);

    if (!pendingRollback) {
      if (action.action === ProcessActionType.Bet) {
        if (nextBalance - amount < 0n) {
          throw new InsufficientFundsException();
        }

        nextBalance -= amount;
      }

      if (action.action === ProcessActionType.Win) {
        nextBalance += amount;
      }
    } else {
      state = ActionState.NoopPreRolledBack;
      rolledBackByActionId = pendingRollback.rollbackActionId;
      await manager.delete(PendingRollbackEntity, {
        originalActionId: action.action_id,
      });
    }

    const txId = randomUUID();

    await manager.insert(ActionLedgerEntity, {
      actionId: action.action_id,
      actionType: this.toActionType(action.action),
      amountMinor: amount.toString(),
      currency: request.currency,
      game: request.game,
      gameId: request.game_id,
      originalActionId: null,
      rolledBackByActionId,
      state,
      txId,
      userId: request.user_id,
    });

    return {
      balance: nextBalance,
      txId,
    };
  }

  private async processRollbackAction(
    manager: EntityManager,
    request: ProcessRequestDto,
    action: ProcessActionDto,
    balance: bigint,
  ): Promise<{ balance: bigint; txId: string }> {
    if (!action.original_action_id) {
      throw new BadRequestException(
        'rollback action requires original_action_id',
      );
    }

    const existingRollback = await manager.findOne(ActionLedgerEntity, {
      where: {
        actionType: ActionType.Rollback,
        originalActionId: action.original_action_id,
      },
    });

    if (existingRollback) {
      return {
        balance,
        txId: existingRollback.txId,
      };
    }

    const originalAction = await manager.findOne(ActionLedgerEntity, {
      where: {
        actionId: action.original_action_id,
      },
      lock: {
        mode: 'pessimistic_write',
      },
    });

    let nextBalance = balance;

    if (!originalAction) {
      await this.insertPendingRollback(manager, request, action);
    } else {
      if (originalAction.actionType === ActionType.Rollback) {
        throw new BadRequestException(
          'rollback action cannot reference a rollback action',
        );
      }

      if (originalAction.state === ActionState.Applied) {
        const amount = BigInt(originalAction.amountMinor ?? '0');

        if (originalAction.actionType === ActionType.Bet) {
          nextBalance += amount;
        }

        if (originalAction.actionType === ActionType.Win) {
          nextBalance -= amount;
        }

        originalAction.state = ActionState.Reversed;
        originalAction.rolledBackByActionId = action.action_id;
        await manager.save(ActionLedgerEntity, originalAction);
      }

      await manager.delete(PendingRollbackEntity, {
        originalActionId: action.original_action_id,
      });
    }

    const txId = randomUUID();

    await manager.insert(ActionLedgerEntity, {
      actionId: action.action_id,
      actionType: ActionType.Rollback,
      amountMinor: null,
      currency: request.currency,
      game: request.game,
      gameId: request.game_id,
      originalActionId: action.original_action_id,
      rolledBackByActionId: null,
      state: ActionState.Applied,
      txId,
      userId: request.user_id,
    });

    return {
      balance: nextBalance,
      txId,
    };
  }

  private async lockOrCreateWallet(
    manager: EntityManager,
    userId: string,
    currency: string,
  ): Promise<PlayerWalletEntity> {
    const lockInput = {
      where: { userId, currency },
      lock: { mode: 'pessimistic_write' as const },
    };

    let wallet = await manager.findOne(PlayerWalletEntity, lockInput);

    if (wallet) {
      return wallet;
    }

    try {
      await manager.insert(PlayerWalletEntity, {
        userId,
        currency,
        balanceMinor: '0',
      });
    } catch (error) {
      if (!this.isUniqueViolation(error)) {
        throw error;
      }
    }

    wallet = await manager.findOne(PlayerWalletEntity, lockInput);

    if (!wallet) {
      throw new InternalServerErrorException('unable to lock or create wallet');
    }

    return wallet;
  }

  private async upsertRound(
    manager: EntityManager,
    request: ProcessRequestDto,
  ): Promise<void> {
    await manager
      .createQueryBuilder()
      .insert()
      .into(GameRoundEntity)
      .values({
        currency: request.currency,
        finished: request.finished ?? false,
        game: request.game,
        gameId: request.game_id,
        userId: request.user_id,
      })
      .orUpdate(['game', 'finished'], ['game_id', 'user_id', 'currency'])
      .execute();
  }

  private async loadExistingActionTxById(
    manager: EntityManager,
    actions: ProcessActionDto[],
  ): Promise<Map<string, string>> {
    const actionIds = Array.from(
      new Set(actions.map((action) => action.action_id)),
    );

    if (actionIds.length === 0) {
      return new Map();
    }

    const existingActions = await manager.find(ActionLedgerEntity, {
      select: {
        actionId: true,
        txId: true,
      },
      where: {
        actionId: In(actionIds),
      },
    });

    return new Map(
      existingActions.map((action) => [action.actionId, action.txId]),
    );
  }

  private async loadPendingRollbacksByOriginalActionId(
    manager: EntityManager,
    actions: ProcessActionDto[],
  ): Promise<Map<string, PendingRollbackEntity>> {
    const forwardActionIds = Array.from(
      new Set(
        actions
          .filter((action) => action.action !== ProcessActionType.Rollback)
          .map((action) => action.action_id),
      ),
    );

    if (forwardActionIds.length === 0) {
      return new Map();
    }

    const pendingRollbacks = await manager.find(PendingRollbackEntity, {
      where: {
        originalActionId: In(forwardActionIds),
      },
    });

    return new Map(
      pendingRollbacks.map((rollback) => [rollback.originalActionId, rollback]),
    );
  }

  private toActionType(action: ProcessActionType): ActionType {
    if (action === ProcessActionType.Bet) {
      return ActionType.Bet;
    }

    if (action === ProcessActionType.Win) {
      return ActionType.Win;
    }

    throw new BadRequestException(
      'rollback actions are implemented in phase 4',
    );
  }

  private async insertPendingRollback(
    manager: EntityManager,
    request: ProcessRequestDto,
    action: ProcessActionDto,
  ): Promise<void> {
    try {
      await manager.insert(PendingRollbackEntity, {
        currency: request.currency,
        gameId: request.game_id,
        originalActionId: action.original_action_id,
        rollbackActionId: action.action_id,
        userId: request.user_id,
      });
    } catch (error) {
      if (!this.isUniqueViolation(error)) {
        throw error;
      }
    }
  }

  private toApiBalance(balance: bigint): number {
    return Number(balance);
  }

  private isUniqueViolation(error: unknown): boolean {
    if (!error || typeof error !== 'object' || !('code' in error)) {
      return false;
    }

    return (error as { code?: string }).code === '23505';
  }
}
