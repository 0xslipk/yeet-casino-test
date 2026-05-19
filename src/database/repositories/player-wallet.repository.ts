import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DeepPartial, Repository } from 'typeorm';
import { PlayerWalletEntity } from '../entities/player-wallet.entity';

@Injectable()
export class PlayerWalletRepository {
  constructor(
    @InjectRepository(PlayerWalletEntity)
    private readonly repository: Repository<PlayerWalletEntity>,
  ) {}

  public create(wallet: DeepPartial<PlayerWalletEntity>): PlayerWalletEntity {
    return this.repository.create(wallet);
  }

  public findByUserCurrency(
    userId: string,
    currency: string,
  ): Promise<PlayerWalletEntity | null> {
    return this.repository.findOne({ where: { userId, currency } });
  }

  public save(wallet: PlayerWalletEntity): Promise<PlayerWalletEntity> {
    return this.repository.save(wallet);
  }
}
