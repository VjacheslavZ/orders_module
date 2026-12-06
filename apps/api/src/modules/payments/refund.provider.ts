import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Currency, MinorUnits } from '@orders/shared';
import type { Env } from '../../config/env.js';

export interface RefundRequest {
  /**
   * The same key always means the same refund: a provider that receives it twice
   * refunds once and returns the first result, so retries cannot pay out twice.
   */
  idempotencyKey: string;
  amount: MinorUnits;
  currency: Currency;
}

export interface RefundResult {
  /** The provider's id for the refund. */
  reference: string;
}

/** Port: swap the simulation for the real payment provider's refund API. */
export abstract class RefundProvider {
  abstract refund(request: RefundRequest): Promise<RefundResult>;
}

/** Refunds nothing; fails at REFUND_FAILURE_RATE to demo retries. */
@Injectable()
export class SimulatedRefundProvider extends RefundProvider {
  private readonly failureRate: number;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.failureRate = config.get('REFUND_FAILURE_RATE', { infer: true });
  }

  async refund(request: RefundRequest): Promise<RefundResult> {
    if (Math.random() < this.failureRate) {
      throw new Error('Refund failed at the payment provider (simulated)');
    }
    // Derived from the key, as a real provider returns the same refund for it.
    return { reference: `re_sim_${request.idempotencyKey}` };
  }
}
