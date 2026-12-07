import { Module } from '@nestjs/common';
import type { Request } from 'express';
import { ClsPluginTransactional } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { ClsModule } from 'nestjs-cls';
import { PrismaModule } from '../prisma/prisma.module.js';
import { REQUEST_ID_HEADER, requestIdFrom } from '../logging/log-context.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * `@Transactional()` on a service method opens one Prisma interactive
 * transaction; every service it calls uses it through `txHost.tx`, and
 * QueueService.send() joins it via pg-boss `fromPrisma`.
 *
 * HTTP requests get a CLS context from the middleware, with the request ID as its
 * CLS ID; background jobs get one from QueueService.work(). The logger tags each
 * line with these IDs (logging/app-logger.ts).
 */
@Module({
  imports: [
    ClsModule.forRoot({
      global: true,
      middleware: {
        mount: true,
        // The request ID: requestLogging() (app.setup.ts) has already put a safe one in
        // the header. The fallback covers an app set up without it.
        generateId: true,
        idGenerator: (req: Request) =>
          requestIdFrom(req.headers[REQUEST_ID_HEADER.toLowerCase()]),
      },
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
