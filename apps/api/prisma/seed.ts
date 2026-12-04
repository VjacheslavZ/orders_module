/**
 * Seeds the "existing" customers and products in the shape given by the brief
 * (prisma/seed-data/*.json). Replace those files with the real data to reseed.
 * Idempotent: re-running updates existing rows and never touches orders.
 * SEED_ONLY_IF_EMPTY=true skips seeding when products already exist (used by Docker setup).
 */
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import type {
  Country,
  Currency,
  ProductCategory,
} from '../src/generated/prisma/enums.js';

interface SeedCoupon {
  code: string;
  expired: boolean;
  discountPercentage: number;
  category: ProductCategory | null;
}
interface SeedCustomer {
  id: string;
  name: string;
  email: string;
  deliveryCountry: Country;
  orderCurrency: Currency;
  completedOrdersCount: number;
  abandonedOrdersCount: number;
  discountCoupons: SeedCoupon[];
}
interface SeedProduct {
  id: string;
  name: string;
  shortDescription: string;
  inStock: number;
  allowSellingWhenOutOfStock: boolean;
  category: ProductCategory | null;
  priceList: { gbpMinor?: number; eurMinor?: number };
}

const readJson = async <T>(file: string): Promise<T> =>
  JSON.parse(
    await readFile(new URL(`./seed-data/${file}`, import.meta.url), 'utf8'),
  ) as T;

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});

async function main() {
  if (
    process.env.SEED_ONLY_IF_EMPTY === 'true' &&
    (await prisma.product.count()) > 0
  ) {
    console.log('Database already seeded, skipping.');
    return;
  }
  const customers = await readJson<SeedCustomer[]>('customers.json');
  const products = await readJson<SeedProduct[]>('products.json');

  for (const p of products) {
    const data = {
      name: p.name,
      shortDescription: p.shortDescription,
      inStock: p.inStock,
      allowSellingWhenOutOfStock: p.allowSellingWhenOutOfStock,
      category: p.category,
      priceGbpMinor: p.priceList.gbpMinor ?? null,
      priceEurMinor: p.priceList.eurMinor ?? null,
    };
    await prisma.product.upsert({
      where: { id: p.id },
      create: { id: p.id, ...data },
      update: data,
    });
  }

  for (const c of customers) {
    const data = {
      name: c.name,
      email: c.email.trim().toLowerCase(),
      deliveryCountry: c.deliveryCountry,
      orderCurrency: c.orderCurrency,
      completedOrdersCount: c.completedOrdersCount,
      abandonedOrdersCount: c.abandonedOrdersCount,
    };
    await prisma.customer.upsert({
      where: { id: c.id },
      create: { id: c.id, ...data },
      update: data,
    });
    for (const coupon of c.discountCoupons) {
      const couponData = {
        expired: coupon.expired,
        discountPercentage: coupon.discountPercentage,
        category: coupon.category,
      };
      await prisma.customerCoupon.upsert({
        where: { customerId_code: { customerId: c.id, code: coupon.code } },
        create: { customerId: c.id, code: coupon.code, ...couponData },
        update: couponData,
      });
    }
  }

  console.log(
    `Seeded ${products.length} products and ${customers.length} customers.`,
  );
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
