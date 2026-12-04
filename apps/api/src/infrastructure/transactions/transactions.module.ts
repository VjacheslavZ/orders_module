import { Module } from '@nestjs/common';
import { ClsPluginTransactional } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { ClsModule } from 'nestjs-cls';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * `@Transactional()` on a service method opens one Prisma interactive
 * transaction; every service it calls uses it through `txHost.tx`, and
 * QueueService.send() joins it via pg-boss `fromPrisma`.
 *
 * HTTP requests get a CLS context from the middleware; background jobs get
 * one from QueueService.work().
 */
@Module({
  imports: [
    ClsModule.forRoot({
      global: true,
      middleware: { mount: true },
      plugins: [
        new ClsPluginTransactional({
          imports: [PrismaModule],
          adapter: new TransactionalAdapterPrisma({
            prismaInjectionToken: PrismaService,
            defaultTxOptions: { timeout: 5_000 },
          }),
        }),
      ],
    }),
  ],
})
export class TransactionsModule {}
