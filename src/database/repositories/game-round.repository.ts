import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DeepPartial, Repository } from 'typeorm';
import { GameRoundEntity } from '../entities/game-round.entity';

@Injectable()
export class GameRoundRepository {
  constructor(
    @InjectRepository(GameRoundEntity)
    private readonly repository: Repository<GameRoundEntity>,
  ) {}

  public create(round: DeepPartial<GameRoundEntity>): GameRoundEntity {
    return this.repository.create(round);
  }

  public findByCompositeId(
    gameId: string,
    userId: string,
    currency: string,
  ): Promise<GameRoundEntity | null> {
    return this.repository.findOne({ where: { gameId, userId, currency } });
  }

  public save(round: GameRoundEntity): Promise<GameRoundEntity> {
    return this.repository.save(round);
  }
}
