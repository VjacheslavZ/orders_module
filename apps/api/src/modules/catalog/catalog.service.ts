import { Inject, Injectable } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import {
  COUNTRY_CURRENCY,
  VAT_RATE_BPS,
  vatOn,
  type Country,
  type Currency,
  type ProductDto,
} from '@orders/shared';
import type { Product } from '../../generated/prisma/client.js';
import type { TxHost } from '../../infrastructure/transactions/tx.js';

/** "Existing" catalogue module: read access plus stock reservation for orders. */
@Injectable()
export class CatalogService {
  constructor(@Inject(TransactionHost) private readonly txHost: TxHost) {}

  async list(deliveryCountry: Country): Promise<ProductDto[]> {
    const products = await this.txHost.tx.product.findMany({
      orderBy: { name: 'asc' },
    });
    return products.map((p) => toProductDto(p, deliveryCountry));
  }

  findMany(ids: string[]) {
    return this.txHost.tx.product.findMany({ where: { id: { in: ids } } });
  }

  /**
   * Atomically reserves stock. Returns false when the product cannot be sold
   * in that quantity. Safe under concurrency without explicit locks.
   */
  async reserveStock(productId: string, quantity: number): Promise<boolean> {
    const { count } = await this.txHost.tx.product.updateMany({
      where: {
        id: productId,
        OR: [
          { inStock: { gte: quantity } },
          { allowSellingWhenOutOfStock: true },
        ],
      },
      data: { inStock: { decrement: quantity } },
    });
    return count === 1;
  }

  async releaseStock(productId: string, quantity: number): Promise<void> {
    await this.txHost.tx.product.update({
      where: { id: productId },
      data: { inStock: { increment: quantity } },
    });
  }
}

export const priceIn = (product: Product, currency: Currency): number | null =>
  currency === 'GBP' ? product.priceGbpMinor : product.priceEurMinor;

/**
 * A product as the shop shows it for a delivery country: in that country's currency and
 * including its VAT. Orders are still priced for the customer's own account (see quote).
 */
export function toProductDto(
  product: Product,
  deliveryCountry: Country,
): ProductDto {
  const currency = COUNTRY_CURRENCY[deliveryCountry];
  const vatRateBps = VAT_RATE_BPS[deliveryCountry];
  const unitPriceNet = priceIn(product, currency);
  return {
    id: product.id,
    name: product.name,
    shortDescription: product.shortDescription,
    category: product.category,
    deliveryCountry,
    currency,
    vatRateBps,
    unitPriceNet,
    unitPriceGross:
      unitPriceNet === null
        ? null
        : unitPriceNet + vatOn(unitPriceNet, vatRateBps),
    available:
      unitPriceNet !== null &&
      (product.inStock > 0 || product.allowSellingWhenOutOfStock),
  };
}
