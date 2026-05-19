import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DATABASE_ENTITIES } from './database.config';
import { ActionLedgerRepository } from './repositories/action-ledger.repository';
import { GameRoundRepository } from './repositories/game-round.repository';
import { PendingRollbackRepository } from './repositories/pending-rollback.repository';
import { PlayerWalletRepository } from './repositories/player-wallet.repository';

const DATABASE_REPOSITORIES = [
  ActionLedgerRepository,
  GameRoundRepository,
  PendingRollbackRepository,
  PlayerWalletRepository,
];

@Module({
  imports: [TypeOrmModule.forFeature(DATABASE_ENTITIES)],
  providers: DATABASE_REPOSITORIES,
  exports: DATABASE_REPOSITORIES,
})
export class DatabaseModule {}
