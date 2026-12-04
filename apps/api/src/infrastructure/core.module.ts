import { type DynamicModule, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from '../config/env.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { QueueModule } from './queue/queue.module.js';
import type { QueueRole } from './queue/queue.service.js';
import { TransactionsModule } from './transactions/transactions.module.js';

/** Config, database, transactions and job queue, shared by both processes. */
@Module({})
export class CoreModule {
  static forRoot(role: QueueRole): DynamicModule {
    return {
      module: CoreModule,
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          cache: true,
          validate: validateEnv,
        }),
        PrismaModule,
        TransactionsModule,
        QueueModule.forRoot(role),
      ],
    };
  }
}
