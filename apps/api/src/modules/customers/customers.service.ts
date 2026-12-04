import { Inject, Injectable } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import type { TxHost } from '../../infrastructure/transactions/tx.js';

/** "Existing" customers module: lookup, coupons and order counters. */
@Injectable()
export class CustomersService {
  constructor(@Inject(TransactionHost) private readonly txHost: TxHost) {}

  findByEmail(email: string) {
    return this.txHost.tx.customer.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
  }

  findCoupon(customerId: string, code: string) {
    return this.txHost.tx.customerCoupon.findUnique({
      where: { customerId_code: { customerId, code: code.trim().toUpperCase() } },
    });
  }

  /** Holds a coupon for one unpaid order. False if already held or redeemed. */
  async reserveCoupon(couponId: string, orderId: string): Promise<boolean> {
    const { count } = await this.txHost.tx.customerCoupon.updateMany({
      where: {
        id: couponId,
        expired: false,
        reservedByOrderId: null,
        redeemedByOrderId: null,
      },
      data: { reservedByOrderId: orderId },
    });
    return count === 1;
  }

  async releaseCoupon(orderId: string): Promise<void> {
    await this.txHost.tx.customerCoupon.updateMany({
      where: { reservedByOrderId: orderId },
      data: { reservedByOrderId: null },
    });
  }

  async redeemCoupon(orderId: string): Promise<void> {
    await this.txHost.tx.customerCoupon.updateMany({
      where: { reservedByOrderId: orderId },
      data: { reservedByOrderId: null, redeemedByOrderId: orderId },
    });
  }

  async incrementCompleted(customerId: string): Promise<void> {
    await this.txHost.tx.customer.update({
      where: { id: customerId },
      data: { completedOrdersCount: { increment: 1 } },
    });
  }

  async incrementAbandoned(customerId: string): Promise<void> {
    await this.txHost.tx.customer.update({
      where: { id: customerId },
      data: { abandonedOrdersCount: { increment: 1 } },
    });
  }
}
