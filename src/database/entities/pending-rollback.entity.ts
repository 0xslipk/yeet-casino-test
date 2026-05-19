import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

@Entity({ name: 'pending_rollbacks' })
export class PendingRollbackEntity {
  @PrimaryColumn({ name: 'original_action_id', type: 'uuid' })
  public originalActionId: string;

  @Column({ name: 'rollback_action_id', type: 'uuid', unique: true })
  public rollbackActionId: string;

  @Column({ name: 'user_id', type: 'text' })
  public userId: string;

  @Column({ name: 'currency', type: 'text' })
  public currency: string;

  @Column({ name: 'game_id', type: 'text' })
  public gameId: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  public createdAt: Date;
}
