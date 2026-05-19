import { Module } from '@nestjs/common';
import { HmacAuthGuard } from './hmac.guard';
import { EnvModule } from '../env/env.module';

@Module({
  imports: [EnvModule],
  providers: [HmacAuthGuard],
  exports: [HmacAuthGuard],
})
export class HmacModule {}
