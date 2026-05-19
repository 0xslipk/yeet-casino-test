import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'player_wallets' })
@Check('chk_player_wallets_balance_non_negative', '"balance_minor" >= 0')
export class PlayerWalletEntity {
  @PrimaryColumn({ name: 'user_id', type: 'text' })
  public userId: string;

  @PrimaryColumn({ name: 'currency', type: 'text' })
  public currency: string;

  @Column({ name: 'balance_minor', type: 'bigint', default: '0' })
  public balanceMinor: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  public createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  public updatedAt: Date;
}
