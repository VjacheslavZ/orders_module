import type {
  Country,
  Currency,
  OrderStatus,
  PaymentStatus,
  ProductCategory,
} from './enums.js';

/** All money values are integers in minor units (pence / cents). */
export type MinorUnits = number;

export interface ProductDto {
  id: string;
  name: string;
  shortDescription: string;
  category: ProductCategory | null;
  /** The delivery country the prices are shown for. */
  deliveryCountry: Country;
  /** That country's currency and standard VAT rate. */
  currency: Currency;
  vatRateBps: number;
  /** Net (ex-VAT) price in that currency; null = not sold in it. */
  unitPriceNet: MinorUnits | null;
  /** The same price including that country's VAT; null = not sold in it. */
  unitPriceGross: MinorUnits | null;
  available: boolean;
}

export interface OrderLineDto {
  productId: string;
  productName: string;
  category: ProductCategory | null;
  quantity: number;
  unitPriceNet: MinorUnits;
  lineNet: MinorUnits;
  discount: MinorUnits;
  vat: MinorUnits;
  lineTotal: MinorUnits;
}

export interface OrderTotalsDto {
  currency: Currency;
  vatRateBps: number;
  subtotalNet: MinorUnits;
  discountTotal: MinorUnits;
  vatTotal: MinorUnits;
  total: MinorUnits;
}

export interface QuoteDto extends OrderTotalsDto {
  deliveryCountry: Country;
  couponCode: string | null;
  lines: OrderLineDto[];
}

export interface OrderSummaryDto {
  id: string;
  number: string;
  customerEmail: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  currency: Currency;
  total: MinorUnits;
  createdAt: string;
}

export interface PaymentAttemptDto {
  id: string;
  outcome: 'success' | 'failure';
  createdAt: string;
}

export interface OrderDetailDto extends OrderSummaryDto, OrderTotalsDto {
  deliveryCountry: Country;
  couponCode: string | null;
  expiresAt: string;
  paidAt: string | null;
  refundedAt: string | null;
  lines: OrderLineDto[];
  paymentAttempts: PaymentAttemptDto[];
  /** Actions the UI may offer for the current status. */
  availableActions: Array<'pay' | 'refund'>;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
