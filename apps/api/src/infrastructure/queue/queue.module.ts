import { type DynamicModule, Global, Module } from '@nestjs/common';
import {
  QUEUE_ROLE,
  QueueService,
  type QueueRole,
} from './queue.service.js';

@Global()
@Module({})
export class QueueModule {
  static forRoot(role: QueueRole): DynamicModule {
    return {
      module: QueueModule,
      providers: [{ provide: QUEUE_ROLE, useValue: role }, QueueService],
      exports: [QueueService],
    };
  }
}
