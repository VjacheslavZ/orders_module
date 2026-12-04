import type { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import type { PrismaService } from '../prisma/prisma.service.js';

/** Inject this in services: `txHost.tx` is the active transaction or the plain client. */
export type TxHost = TransactionHost<TransactionalAdapterPrisma<PrismaService>>;
