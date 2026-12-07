import { Controller, Get, Query } from '@nestjs/common';
import { Country } from '@orders/shared';
import { z } from 'zod';
import { CatalogService } from './catalog.service.js';

const listProductsQuery = z.object({
  /** Prices are shown in this country's currency, including its VAT. */
  country: z.enum([Country.GB, Country.IE]).default(Country.GB),
});

@Controller('products')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  list(
    @Query({ schema: listProductsQuery })
    query: z.infer<typeof listProductsQuery>,
  ) {
    return this.catalog.list(query.country);
  }
}
