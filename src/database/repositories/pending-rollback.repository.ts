import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DeepPartial, DeleteResult, Repository } from 'typeorm';
import { PendingRollbackEntity } from '../entities/pending-rollback.entity';

@Injectable()
export class PendingRollbackRepository {
  constructor(
    @InjectRepository(PendingRollbackEntity)
    private readonly repository: Repository<PendingRollbackEntity>,
  ) {}

  public create(
    rollback: DeepPartial<PendingRollbackEntity>,
  ): PendingRollbackEntity {
    return this.repository.create(rollback);
  }

  public findByOriginalActionId(
    originalActionId: string,
  ): Promise<PendingRollbackEntity | null> {
    return this.repository.findOne({ where: { originalActionId } });
  }

  public save(rollback: PendingRollbackEntity): Promise<PendingRollbackEntity> {
    return this.repository.save(rollback);
  }

  public deleteByOriginalActionId(
    originalActionId: string,
  ): Promise<DeleteResult> {
    return this.repository.delete({ originalActionId });
  }
}
