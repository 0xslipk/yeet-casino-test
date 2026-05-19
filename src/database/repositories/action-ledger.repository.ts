import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DeepPartial, Repository } from 'typeorm';
import { ActionLedgerEntity } from '../entities/action-ledger.entity';

@Injectable()
export class ActionLedgerRepository {
  constructor(
    @InjectRepository(ActionLedgerEntity)
    private readonly repository: Repository<ActionLedgerEntity>,
  ) {}

  public create(entry: DeepPartial<ActionLedgerEntity>): ActionLedgerEntity {
    return this.repository.create(entry);
  }

  public findByActionId(actionId: string): Promise<ActionLedgerEntity | null> {
    return this.repository.findOne({ where: { actionId } });
  }

  public save(entry: ActionLedgerEntity): Promise<ActionLedgerEntity> {
    return this.repository.save(entry);
  }
}
