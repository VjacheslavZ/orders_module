import { Controller, Get, Query } from '@nestjs/common';
import { Currency } from '@orders/shared';
import { z } from 'zod';
import { CatalogService } from './catalog.service.js';

const listProductsQuery = z.object({
  currency: z.enum([Currency.GBP, Currency.EUR]).default(Currency.GBP),
});

@Controller('products')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  list(@Query({ schema: listProductsQuery }) query: z.infer<typeof listProductsQuery>) {
    return this.catalog.list(query.currency);
  }
}
