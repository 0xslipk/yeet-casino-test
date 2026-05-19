import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'game_rounds' })
export class GameRoundEntity {
  @PrimaryColumn({ name: 'game_id', type: 'text' })
  public gameId: string;

  @PrimaryColumn({ name: 'user_id', type: 'text' })
  public userId: string;

  @PrimaryColumn({ name: 'currency', type: 'text' })
  public currency: string;

  @Column({ name: 'game', type: 'text' })
  public game: string;

  @Column({ name: 'finished', type: 'boolean', default: false })
  public finished: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  public createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  public updatedAt: Date;
}
