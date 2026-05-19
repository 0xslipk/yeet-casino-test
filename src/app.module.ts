import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LoggerModule } from 'nestjs-pino';
import { AppController } from './app.controller';
import { createDatabaseModuleOptions } from './database/database.config';
import { DatabaseModule } from './database/database.module';
import { EnvModule } from './env/env.module';
import { EnvService } from './env/env.service';
import { HmacAuthGuard } from './hmac/hmac.guard';
import { HmacModule } from './hmac/hmac.module';
import { IdempotencyInterceptor } from './idempotency/idempotency.interceptor';
import { IdempotencyModule } from './idempotency/idempotency.module';
import { ProcessModule } from './process/process.module';
import { ReportModule } from './report/report.module';

@Module({
  imports: [
    EnvModule,
    HmacModule,
    IdempotencyModule,
    ProcessModule,
    ReportModule,
    LoggerModule.forRootAsync({
      imports: [EnvModule],
      inject: [EnvService],
      useFactory: async (env: EnvService) => env.getPinoConfig(),
    }),
    TypeOrmModule.forRootAsync({
      imports: [EnvModule],
      inject: [EnvService],
      useFactory: async (env: EnvService) =>
        createDatabaseModuleOptions({
          database: env.POSTGRES_DB,
          host: env.POSTGRES_HOST,
          password: env.POSTGRES_PASSWORD,
          port: env.POSTGRES_PORT,
          ssl: env.isProduction(),
          username: env.POSTGRES_USER,
        }),
    }),
    DatabaseModule,
  ],
  controllers: [AppController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: HmacAuthGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: IdempotencyInterceptor,
    },
  ],
})
export class AppModule {}
