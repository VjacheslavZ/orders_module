import { ErrorCode } from '@orders/shared';
import { NotFoundError } from '../../common/errors/app-error.js';

export class OrderNotFoundError extends NotFoundError {
  constructor(orderId: string) {
    super(ErrorCode.ORDER_NOT_FOUND, `Order ${orderId} not found`);
  }
}
