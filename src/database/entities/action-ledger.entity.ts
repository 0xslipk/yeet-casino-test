import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

export enum ActionType {
  Bet = 'bet',
  Win = 'win',
  Rollback = 'rollback',
}

export enum ActionState {
  Applied = 'applied',
  NoopPreRolledBack = 'noop_prerolled_back',
  Reversed = 'reversed',
}

@Entity({ name: 'action_ledger' })
@Index('idx_action_ledger_game_processed', ['gameId', 'processedAt'])
@Index('idx_action_ledger_processed_user_currency', [
  'processedAt',
  'userId',
  'currency',
])
@Index('idx_action_ledger_user_currency_processed', [
  'userId',
  'currency',
  'processedAt',
])
@Index('idx_action_ledger_original_action_id_not_null', ['originalActionId'], {
  where: '"original_action_id" IS NOT NULL',
})
export class ActionLedgerEntity {
  @PrimaryColumn({ name: 'action_id', type: 'uuid' })
  public actionId: string;

  @Column({ name: 'tx_id', type: 'uuid', unique: true })
  public txId: string;

  @Column({ name: 'user_id', type: 'text' })
  public userId: string;

  @Column({ name: 'currency', type: 'text' })
  public currency: string;

  @Column({ name: 'game_id', type: 'text' })
  public gameId: string;

  @Column({ name: 'game', type: 'text' })
  public game: string;

  @Column({
    name: 'action_type',
    type: 'enum',
    enum: ActionType,
    enumName: 'action_ledger_action_type_enum',
  })
  public actionType: ActionType;

  @Column({ name: 'amount_minor', type: 'bigint', nullable: true })
  public amountMinor: string | null;

  @Column({ name: 'original_action_id', type: 'uuid', nullable: true })
  public originalActionId: string | null;

  @Column({
    name: 'state',
    type: 'enum',
    enum: ActionState,
    enumName: 'action_ledger_state_enum',
    default: ActionState.Applied,
  })
  public state: ActionState;

  @Column({
    name: 'processed_at',
    type: 'timestamptz',
    default: () => 'CURRENT_TIMESTAMP',
  })
  public processedAt: Date;

  @Column({ name: 'rolled_back_by_action_id', type: 'uuid', nullable: true })
  public rolledBackByActionId: string | null;
}
